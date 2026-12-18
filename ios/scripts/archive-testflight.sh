#!/bin/sh
# Archives the iOS app (the Aturi scheme, Release) with its share and Safari
# extensions, and either exports it for App Store Connect or uploads it to
# TestFlight.
#
#   sh ios/scripts/archive-testflight.sh            archive, then export
#   sh ios/scripts/archive-testflight.sh --upload   archive, then upload
#
# Output goes to build/testflight/<build number>/ at the repo root
# (gitignored): Aturi.xcarchive, the ExportOptions.plist this script wrote,
# and, without --upload, Aturi.ipa.
#
# Build number. App Store Connect refuses a build number it has seen for
# the same version, so every archive gets a new one: the UTC time as
# YYYYMMDD.HHMM, which only grows, whichever branch it is cut from. Set
# BUILD_NUMBER to choose one. It overrides CURRENT_PROJECT_VERSION, which
# the app and all three extensions read, so they always match (App Store
# Connect rejects an extension whose version differs from its app's).
#
# Signing is automatic, with the team in project.yml (DEVELOPMENT_TEAM in
# the environment overrides it). -allowProvisioningUpdates lets xcodebuild
# register the App IDs and capabilities and create the certificates it
# needs, through the Apple ID signed in under Xcode > Settings > Accounts.
# An archive is signed for development first and only re-signed for the
# App Store at export, and a development profile must name at least one
# device, so the team needs a registered device before its first archive:
# connect an iPhone (unlocked, trusting this Mac) and
# -allowProvisioningDeviceRegistration registers it, or add its UDID under
# Certificates, Identifiers & Profiles > Devices.
# Uploading uses that Apple ID too, or an App Store Connect API key when
# ASC_KEY_PATH, ASC_KEY_ID and ASC_ISSUER_ID are all set.
#
# The extension's web build runs as part of the archive, so `npm ci` must
# have been run in the repo root and in extension/.
set -eu

fail() {
  echo "error: $*" >&2
  exit 1
}

upload=0
for arg in "$@"; do
  case "$arg" in
    --upload) upload=1 ;;
    -h|--help) sed -n '2,34p' "$0"; exit 0 ;;
    *) fail "unknown argument: $arg" ;;
  esac
done

ios_dir="$(cd "$(dirname "$0")/.." && pwd)"
repo="$(cd "$ios_dir/.." && pwd)"

[ -d "$repo/node_modules" ] && [ -d "$repo/extension/node_modules" ] ||
  fail "run npm ci in the repo root and in extension/ first; the archive builds the Safari extension"

team_args=""
if [ -n "${DEVELOPMENT_TEAM:-}" ]; then
  team_args="DEVELOPMENT_TEAM=$DEVELOPMENT_TEAM"
fi
team="${DEVELOPMENT_TEAM:-$(sed -n 's/^ *DEVELOPMENT_TEAM: *//p' "$ios_dir/project.yml" | head -n 1)}"
[ -n "$team" ] || fail "no team: set DEVELOPMENT_TEAM in project.yml or the environment"

# App Store Connect API key, all three or none. From here on "$@" holds
# the authentication flags passed to both xcodebuild calls.
set --
if [ -n "${ASC_KEY_PATH:-}${ASC_KEY_ID:-}${ASC_ISSUER_ID:-}" ]; then
  [ -n "${ASC_KEY_PATH:-}" ] && [ -n "${ASC_KEY_ID:-}" ] && [ -n "${ASC_ISSUER_ID:-}" ] ||
    fail "set all of ASC_KEY_PATH, ASC_KEY_ID and ASC_ISSUER_ID, or none"
  set -- -authenticationKeyPath "$ASC_KEY_PATH" \
    -authenticationKeyID "$ASC_KEY_ID" \
    -authenticationKeyIssuerID "$ASC_ISSUER_ID"
fi

# Last check before anything is written.
build="${BUILD_NUMBER:-$(date -u +%Y%m%d.%H%M)}"
out="$repo/build/testflight/$build"
[ -e "$out" ] && fail "$out already exists; wait a minute or set BUILD_NUMBER"
mkdir -p "$out"

commit="$(git -C "$repo" rev-parse --short HEAD 2>/dev/null || echo unknown)"
if [ -n "$(git -C "$repo" status --porcelain --untracked-files=no 2>/dev/null)" ]; then
  echo "warning: the working tree has uncommitted changes; they go into this build" >&2
fi
echo "Archiving Aturi $build from $commit for team $team"

# shellcheck disable=SC2086 # team_args is empty or one word
xcodebuild archive \
  -project "$ios_dir/Aturi.xcodeproj" \
  -scheme Aturi \
  -configuration Release \
  -destination 'generic/platform=iOS' \
  -archivePath "$out/Aturi.xcarchive" \
  -allowProvisioningUpdates \
  -allowProvisioningDeviceRegistration \
  "$@" \
  CURRENT_PROJECT_VERSION="$build" \
  $team_args

if [ "$upload" -eq 1 ]; then
  destination=upload
else
  destination=export
fi

# manageAppVersionAndBuildNumber is off so the build number above is the
# one App Store Connect sees, not one Xcode picks during export.
cat >"$out/ExportOptions.plist" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>method</key>
  <string>app-store-connect</string>
  <key>destination</key>
  <string>$destination</string>
  <key>teamID</key>
  <string>$team</string>
  <key>signingStyle</key>
  <string>automatic</string>
  <key>uploadSymbols</key>
  <true/>
  <key>manageAppVersionAndBuildNumber</key>
  <false/>
</dict>
</plist>
EOF

xcodebuild -exportArchive \
  -archivePath "$out/Aturi.xcarchive" \
  -exportPath "$out" \
  -exportOptionsPlist "$out/ExportOptions.plist" \
  -allowProvisioningUpdates \
  "$@"

if [ "$upload" -eq 1 ]; then
  echo "Uploaded Aturi $build. It shows in App Store Connect > TestFlight once processing finishes."
else
  echo "Exported $out/Aturi.ipa. Run with --upload to send a build to TestFlight."
fi
