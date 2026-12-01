/**
 * The App Store listing for the Aturi app (`ios/`).
 *
 * The iPhone and iPad app and the Mac app are one App Store product (the Mac
 * app shares the iOS bundle ID for universal purchase; see ios/README.md), and
 * each carries the Safari extension for its platform. So one listing is where
 * Safari users on any Apple device get the extension, and where the Smart App
 * Banner on iPhone and iPad sends people.
 *
 * The id is the app's numeric Apple ID (App Store Connect, App Information),
 * set as NEXT_PUBLIC_IOS_APP_STORE_ID. It is public and the download buttons
 * that link to it run in the browser, hence the NEXT_PUBLIC_ prefix; like
 * every NEXT_PUBLIC_ value it is read at build time, so a deploy has to be
 * rebuilt after setting it. Until it is set, or if it isn't a number, Safari
 * is not offered as a download and no banner is shown: the site behaves as it
 * did before the app existed.
 */

const raw = process.env.NEXT_PUBLIC_IOS_APP_STORE_ID?.trim();

export const APP_STORE_ID: string | null = raw && /^\d+$/.test(raw) ? raw : null;

export const APP_STORE_URL: string | null = APP_STORE_ID
  ? `https://apps.apple.com/app/id${APP_STORE_ID}`
  : null;
