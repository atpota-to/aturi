import type { Metadata } from 'next';
import { pageMetadata } from '@/lib/pageMetadata';
import Link from 'next/link';
import Header from '@/components/Header';

export const metadata: Metadata = pageMetadata({
  title: 'Terms & Privacy Policy - aturi.to',
  description:
    'Terms of service and privacy policy for aturi.to and its associated products, including the web app, Atmosphere Explorer, Record Editor, OAuth sign-in, preference sync, and the Aturi browser extension.',
});

const CONTACT_EMAIL = 'contact@aturi.to';
// GitHub is the primary repository; tangled.org/atpota.to/aturi mirrors it.
const REPO_URL = 'https://github.com/atpota-to/aturi';
const ISSUES_URL = 'https://github.com/atpota-to/aturi/issues';
const BSKY_PROFILE_URL = 'https://bsky.app/profile/atpota.to';
const EXTENSION_PRIVACY_URL = '/extension/privacy';

export default function TermsPage() {
  return (
    <div style={{ position: 'relative', overflowX: 'clip' }}>
      {/* Header is a direct child of the page wrapper — matching the home,
          explore, profile, and account pages — so it uses its normal full
          width instead of being boxed into (and pushed down by) the narrow
          content column. */}
      <Header compact />

      <div className="fn-c-wrap" data-width="article">
        <header className="fn-c-head">
          <h1 className="fn-c-title">Terms of Service &amp; Privacy Policy</h1>
          <p className="fn-c-meta">Last updated: December 7, 2026</p>
        </header>

        <article className="fn-c-sheet fn-prose">
          {/* Overview */}
          <section>
            <h2>Overview</h2>
            <p>
              aturi.to (&ldquo;<strong>Aturi</strong>,&rdquo; &ldquo;
              <strong>we</strong>,&rdquo; &ldquo;<strong>us</strong>,&rdquo; or
              &ldquo;<strong>our</strong>&rdquo;) is a free, open-source
              ecosystem of tools for navigating the Atmosphere: the
              federated network of services built on the AT Protocol
              (atproto). These Terms of Service and Privacy Policy (together,
              this &ldquo;<strong>Agreement</strong>&rdquo;) govern your use
              of all Aturi products, including:
            </p>
            <ul>
              <li>
                The <strong>aturi.to web app</strong>, including the universal
                link router, profile and record landing pages, OpenGraph image
                generation, the public Resolve API, and oEmbed metadata.
              </li>
              <li>
                The <strong>Atmosphere Explorer</strong> (the &ldquo;Explore&rdquo;
                feature), which lets visitors browse public repository data,
                identity history (via the PLC directory), collections, a live
                Jetstream commit feed, backlinks (via the Constellation
                third-party index), and cached reputation scores (via the
                cred.blue third-party API) for any account on the Atmosphere.
              </li>
              <li>
                The <strong>Record Editor</strong> and other authenticated
                features that allow you, after signing in, to create, read,
                update, or delete records and upload blobs in your own atproto
                repository.
              </li>
              <li>
                <strong>Sign in with atproto</strong> (OAuth) and{' '}
                <strong>preference sync</strong> via your Personal Data Server
                (&ldquo;<strong>PDS</strong>&rdquo;). When you sign in, you can
                personalize the Service by reordering, hiding, grouping,
                renaming, pinning, and starring waypoints, adding your own
                custom waypoints, and storing other non-sensitive UI choices.
                These preferences are written to a record on your own PDS
                (NSID <code>to.aturi.actor.preferences</code>, rkey{' '}
                <code>self</code>) so they follow you across devices and
                clients. Where your PDS supports atproto spaces and you grant
                the permission, the record is kept in a private space only
                your account can read; otherwise it is a public record in your
                repository. You can also publish a public declaration of the
                clients you prefer for opening links (NSID{' '}
                <code>to.aturi.client.declaration</code>, rkey{' '}
                <code>self</code>), which other apps may read. Any other
                authenticated functionality offered through aturi.to is also
                covered.
              </li>
              <li>
                The <strong>Aturi browser extension</strong> for Chrome,
                Firefox, Safari, and other supported browsers, including its
                detection, Inspect, auto-redirect, and waypoint-jump features.
                The extension is also governed by its dedicated{' '}
                <Link href={EXTENSION_PRIVACY_URL}>
                  Extension Privacy Policy
                </Link>
                , which controls in case of any conflict with this Agreement.
              </li>
              <li>
                Any other websites, APIs, integrations, share-sheet endpoints,
                Apple Shortcuts, or related features we make available under
                the aturi.to brand (collectively with the items above, the
                &ldquo;<strong>Service</strong>&rdquo;).
              </li>
            </ul>
            <p>
              By accessing or using any part of the Service, you agree to be
              bound by this Agreement. If you do not agree, do not use the
              Service. If you are using the Service on behalf of an entity,
              you represent that you have authority to bind that entity, and
              &ldquo;you&rdquo; refers to that entity.
            </p>
            <p>
              The Service is provided free of charge. We may add, change, or
              remove features at any time and without notice.
            </p>
          </section>

          {/* Terms of Service */}
          <section>
            <h2>Terms of Service</h2>

            <h3>1. Eligibility</h3>
            <p>
              You must be at least 13 years of age (or the minimum age of
              digital consent in your jurisdiction, if higher) to use the
              Service. By using the Service, you represent and warrant that
              (a) you meet this age requirement, (b) you have the legal
              capacity to enter into this Agreement, and (c) your use of the
              Service does not violate any applicable law or regulation, any
              order of any court or government authority, or any agreement
              you have with a third party.
            </p>

            <h3>2. The Service</h3>
            <p>
              Aturi is, in substance, a routing and inspection layer over
              public data and identities that already exist on the Atmosphere.
              You should understand the following before using it:
            </p>
            <ul>
              <li>
                <strong>Universal link routing.</strong> aturi.to URLs resolve
                to a landing page that lets the recipient pick which
                third-party Atmosphere client they want to use to view a
                profile, post, list, or other public record. We do not host,
                store, modify, or curate the underlying content.
              </li>
              <li>
                <strong>Explore.</strong> The Atmosphere Explorer renders
                public repository data fetched on demand from public Personal
                Data Servers, the Bluesky AppView (
                <code>public.api.bsky.app</code>), the PLC directory (
                <code>plc.directory</code>) for identity-history lookups,
                the Constellation third-party backlink index (
                <code>constellation.microcosm.blue</code>) for incoming-link
                aggregates, the cred.blue third-party API for cached
                reputation scores when available, and a public Jetstream
                relay (a WebSocket firehose of public atproto commits) for
                live feed views. Aturi does not warehouse this data; we
                display what those upstream services return, when you
                request it. Some of these services are operated by third
                parties and may be unavailable, rate-limited, or removed at
                any time.
              </li>
              <li>
                <strong>Record Editor and authenticated actions.</strong> When
                you sign in with atproto OAuth and grant write scopes,
                authenticated actions (create, update, delete records;
                upload blobs) are performed by your browser directly against
                your PDS using your DPoP-bound access tokens. Aturi acts as a
                client interface; the resulting data lives in your repository
                on your PDS, not on our servers. You are solely responsible
                for any record you create, modify, or delete through the
                Service, including the consequences of deletion (such as
                broken references, lost engagement metadata, or removal of
                content others have linked to).
              </li>
              <li>
                <strong>Preference sync and personalization.</strong> If you
                sign in, the Service may store non-sensitive preferences,
                including waypoint groups (name and order), per-group
                waypoint ordering, hidden/visible/pinned waypoints, custom
                waypoints you have defined (display name, domain, URL
                templates, supported record types), and other UI choices,
                as a record on your own PDS (NSID{' '}
                <code>to.aturi.actor.preferences</code>, rkey{' '}
                <code>self</code>). If your PDS supports atproto spaces and
                you grant the &ldquo;Sync settings privately&rdquo;
                permission, the record is stored in a personal space (
                <code>to.aturi.preferences</code>, key <code>self</code>)
                that your PDS creates for this purpose, and any older public
                copy is moved into it and then deleted from your public
                repository. Otherwise it is stored as a public record in your
                repository. Either way the authoritative copy lives on your
                PDS, under your control. A local copy is kept in your
                browser&rsquo;s storage for fast access and to support
                anonymous use. You can delete the preferences record at any
                time using the Service or any other atproto client. We do not
                maintain a separate copy.
              </li>
              <li>
                <strong>Preferred clients declaration.</strong> If you sign
                in, you can publish which apps you prefer for opening each
                kind of link (for example, your Bluesky client and your
                record explorer, optionally different on mobile and desktop)
                as a record in your own PDS (NSID{' '}
                <code>to.aturi.client.declaration</code>, rkey{' '}
                <code>self</code>). Unlike your preferences, this record is
                written only when you choose to publish it, and it exists so
                that other apps can read it: anyone can read it, and other
                apps may use it to decide where to send your links. We do not
                control how other apps use it. The Service also reads it to
                apply your declared clients to auto-redirect wherever you
                have not chosen a favorite. You can change or delete it at
                any time using the Service or any other atproto client. We do
                not maintain a separate copy.
              </li>
              <li>
                <strong>Resolve API and oEmbed.</strong> Aturi exposes a
                public Resolve API and oEmbed endpoint that accept an HTTP(S)
                URL or AT URI and return structured metadata, including a
                list of waypoint URLs that can render the same content. To
                detect AT URIs in HTML pages, the Resolve API may fetch a
                limited portion of the page over standard HTTP(S) using a
                clearly identified user agent.
              </li>
              <li>
                <strong>Browser extension.</strong> The browser extension is
                distributed via official browser web stores (Chrome Web
                Store, Firefox Add-ons, and the Mac App Store for Safari).
                In addition to one-click waypoint jumping and auto-redirect,
                the extension offers <strong>AT URI detection</strong> (a
                content script that passively looks for{' '}
                <code>&lt;link href=&quot;at://&hellip;&quot;&gt;</code> in
                the document head on pages you visit, so the popup can offer
                relevant waypoints) and an <strong>Inspect</strong> view
                (which, when you open it, scans the active page for AT URIs
                in head, meta, anchor, JSON-LD, and body text, and then
                fetches identity, record, and backlink data from public
                atproto services to display details inline). Its full data
                handling, network requests, and permissions are described in
                the{' '}
                <Link href={EXTENSION_PRIVACY_URL}>
                  Extension Privacy Policy
                </Link>
                . The extension does not transmit data to Aturi-operated
                servers in normal use.
              </li>
            </ul>
            <p>
              Atmosphere data is, by its nature, public. Records you publish
              to the AT Protocol are visible to anyone with access to your
              PDS or the relevant AppView, regardless of whether you use
              Aturi.
            </p>

            <h3>3. Your account and authentication</h3>
            <p>
              Aturi authentication is performed entirely through standard
              atproto OAuth. We do not operate an identity provider and do
              not issue or store passwords. Your atproto identity is
              administered by your PDS host and any associated identity
              authority. Your continued ability to sign in depends on those
              upstream providers.
            </p>
            <p>
              Aturi offers two sign-in methods, and which one you use
              determines whether anything about your session is stored on
              our servers at all:
            </p>
            <ul>
              <li>
                <strong>Browser sign-in</strong> (the original method).
                Nothing leaves your browser. See the token bullet below.
              </li>
              <li>
                <strong>Backend sign-in.</strong> Your tokens are held by
                Aturi&rsquo;s server rather than by your browser, which is
                what allows a sign-in to last indefinitely instead of
                expiring roughly every two weeks. This requires us to keep
                a record for each signed-in account: your DID, your OAuth
                tokens (encrypted at rest), and a row per signed-in device.
                That record is a user account database in the ordinary
                sense of the term, and it exists only for accounts that
                have used this method.
              </li>
            </ul>
            <p>
              When you sign in:
            </p>
            <ul>
              <li>
                You authorize Aturi to act as an OAuth client against your
                PDS within the scopes you grant at the consent screen
                (e.g., create, update, delete records; upload blobs). Reads
                of records in your own repository are public and are not
                gated by a scope.
              </li>
              <li>
                Access and refresh tokens are always bound to a DPoP key.
                With browser sign-in that key is generated in your browser,
                the tokens are stored in your browser&rsquo;s local storage
                (e.g., IndexedDB), and neither is transmitted to Aturi
                servers. With backend sign-in the key and tokens are
                generated and held by Aturi&rsquo;s server, encrypted at
                rest, and your browser instead holds an opaque session
                cookie that carries no atproto credential. In both cases
                you can revoke Aturi&rsquo;s access at any time through
                your PDS.
              </li>
              <li>
                Signing out ends the session on the device you used. With
                backend sign-in you can also see and end each signed-in
                device individually from your account settings, and
                &ldquo;sign out everywhere&rdquo; additionally revokes
                Aturi&rsquo;s access at your PDS and deletes the stored
                tokens. Revoking from your PDS alone stops the tokens
                working but does not by itself delete our copy; that copy is
                removed when you sign out, when a request finds the grant
                revoked, or by the retention sweep described below.
              </li>
              <li>
                You are responsible for safeguarding your atproto credentials
                and the device(s) where you sign in. Any action taken
                through a signed-in session is your action, including
                creating, modifying, or deleting records in your repository.
              </li>
              <li>
                We may decline to authenticate any request, end any session,
                or refuse to service any OAuth client interaction at our
                sole discretion, including to protect the Service or comply
                with applicable law.
              </li>
            </ul>

            <h3>4. Your content and your repository</h3>
            <p>
              The Service does not host user content. When you create,
              update, or delete records or upload blobs while signed in, you
              are doing so against your own atproto repository on your own
              PDS. You retain all right, title, and interest in and to your
              content, subject to the protocols, terms, and policies of the
              PDS, AppView, and downstream services that store and propagate
              it.
            </p>
            <p>
              You represent and warrant that:
            </p>
            <ul>
              <li>
                You have all rights necessary to create, modify, and publish
                any content you operate on through the Service.
              </li>
              <li>
                Your content and your use of the Service do not infringe,
                misappropriate, or violate any third party&rsquo;s
                intellectual property, privacy, publicity, contract, or
                other rights, and do not violate any applicable law.
              </li>
              <li>
                You understand that records published via the AT Protocol
                are public, may be replicated by third parties (including
                AppViews, relays, mirrors, and archives), and that deleting
                a record from your PDS does not guarantee deletion from
                those third parties.
              </li>
            </ul>
            <p>
              To the extent any content you create or modify through the
              Service is processed by or briefly transits Aturi
              infrastructure in the course of operating the Service (for
              example, parsing or rendering inside your browser), you grant
              Aturi a worldwide, non-exclusive, royalty-free license to
              perform such processing solely for the purpose of providing
              the Service to you. No other license is granted.
            </p>

            <h3>5. Acceptable use</h3>
            <p>You agree that you will not, and will not attempt to:</p>
            <ul>
              <li>Violate any applicable law, regulation, or court order;</li>
              <li>
                Use the Service to harass, threaten, defame, dox, stalk, or
                otherwise harm any person, or to incite or facilitate
                violence;
              </li>
              <li>
                Create, modify, distribute, or share content that is
                illegal, including content that sexually exploits or
                endangers minors, infringes intellectual property, or
                violates export control or sanctions law;
              </li>
              <li>
                Use the Service to send unsolicited bulk communications,
                spam, phishing, malware, ransomware, scams, or fraudulent
                content;
              </li>
              <li>
                Probe, scan, overload, disrupt, degrade, or test the
                vulnerability of the Service or its infrastructure, or
                attempt to bypass any rate limits, throttling, abuse
                protections, authentication, or security mechanism;
              </li>
              <li>
                Access the Service, or any account or repository, using
                automated means in a manner that imposes a disproportionate
                load, or that is not consistent with this Agreement;
              </li>
              <li>
                Reverse engineer, decompile, or disassemble any portion of
                the Service except to the extent that activity is expressly
                permitted by applicable law or by the open-source license
                governing our code;
              </li>
              <li>
                Impersonate any person or entity, misrepresent your
                affiliation, or misrepresent the origin of any record or
                link;
              </li>
              <li>
                Use the Service to redirect to, or otherwise route traffic
                to, malicious, deceptive, or unlawful destinations;
              </li>
              <li>
                Use the Service in any way that could damage, disable, or
                impair the Service, the rights of other users, or the
                broader atproto ecosystem.
              </li>
            </ul>
            <p>
              We may investigate suspected violations, cooperate with law
              enforcement, and take any action we deem appropriate,
              including blocking IP addresses, refusing service to specific
              identities, removing or rejecting links, suspending OAuth
              sessions, or terminating access entirely, in each case without
              notice and at our sole discretion.
            </p>

            <h3>6. Third-party services and destinations</h3>
            <p>
              The Service interoperates with and routes to third-party
              services that we do not control, including without limitation:
            </p>
            <ul>
              <li>
                The <strong>Bluesky AppView</strong> (
                <code>public.api.bsky.app</code>): profile lookups,
                handle resolution, post/list fetches.
              </li>
              <li>
                The <strong>PLC directory</strong> (
                <code>plc.directory</code>): DID document and
                identity-audit-log lookups for Explore.
              </li>
              <li>
                <strong>Constellation</strong> (
                <code>constellation.microcosm.blue</code>): a
                third-party backlink index queried for incoming-reference
                counts on records.
              </li>
              <li>
                <strong>cred.blue</strong> (<code>api.cred.blue</code>): a
                third-party reputation/score API queried to display a
                cached score badge on certain profile pages.
              </li>
              <li>
                <strong>Slingshot</strong> (
                <code>slingshot.microcosm.blue</code>): a third-party
                cache of public records and identities, queried to read
                records and resolve handles without asking each PDS.
              </li>
              <li>
                <strong>UFOs</strong> (<code>ufos-api.microcosm.blue</code>):
                a third-party index of lexicon activity across the network,
                queried for the lexicon explorer&rsquo;s counts and trends.
              </li>
              <li>
                <strong>atpota.to</strong>: the maintainer&rsquo;s weather
                station for the network, queried for the atmospheric
                conditions shown on the Explore page.
              </li>
              <li>
                <strong>Other AppViews and relays</strong>, when a tool asks
                them: Blacksky&rsquo;s AppView (
                <code>api.blacksky.community</code>) or any host you enter in
                the shadowban checker, and the relays the relay and PDS
                checks ask about a host.
              </li>
              <li>
                <strong>Google Public DNS</strong> (<code>dns.google</code>):
                DNS-over-HTTPS lookups of the <code>_atproto</code> TXT
                records that prove a handle or name a lexicon&rsquo;s
                authority.
              </li>
              <li>
                <strong>Google Fonts</strong> (
                <code>fonts.googleapis.com</code>,{' '}
                <code>fonts.gstatic.com</code>): the site&rsquo;s typefaces,
                which your browser loads from Google with each page.
              </li>
              <li>
                <strong>The npm registry, GitHub and Tangled</strong>: release
                versions for the PDS version check, read by our server. These
                requests carry nothing about you.
              </li>
              <li>
                A public <strong>Jetstream relay</strong> WebSocket (e.g.,{' '}
                <code>jetstream2.us-east.bsky.network</code>): live
                stream of public atproto commits used to render the Explore
                live feed. Standard connection metadata (IP address, user
                agent) is visible to the relay operator while the connection
                is open.
              </li>
              <li>
                Your <strong>PDS and identity authority</strong>:{' '}
                authentication, repository reads and writes, blob
                uploads.
              </li>
              <li>
                <strong>Third-party Atmosphere clients and waypoints</strong>{' '}
                (e.g., Bluesky, Anisota, Blacksky, Red Dwarf, Leaflet,
                Tangled, Margin, Grain, Pinkleap, Semble, Streamplace,
                Popfeed, Sifa, Blento, PDSls, atp.tools) and{' '}
                <strong>custom waypoints you define</strong>.
              </li>
              <li>
                <strong>Vercel</strong>: hosting, edge runtime, and
                anonymous analytics.
              </li>
              <li>
                <strong>Supabase</strong> (PostgreSQL, us-east-1):{' '}
                database for backend sign-in only. Holds, per signed-in
                account, your DID, your OAuth tokens (encrypted at rest
                with a key held outside the database), the scopes you
                granted, your PDS address, one row per signed-in device,
                and a record of which space authorities you have agreed to
                contact on your behalf. Starting a sign-in also briefly
                writes the in-progress authorization state and a
                rate-limiting counter keyed to a coarse client identifier;
                both are short-lived and swept. Nothing is stored here for
                visitors who never begin a backend sign-in, or who use
                browser sign-in.
              </li>
              <li>
                Browser web stores and operating-system vendors (
                <strong>Google</strong>, <strong>Mozilla</strong>,{' '}
                <strong>Apple</strong>) that distribute the extension and
                may, depending on your settings, sync extension storage
                across your devices.
              </li>
            </ul>
            <p>
              Your use of any third-party service is governed by that
              service&rsquo;s own terms and privacy policy. Aturi makes no
              representations or warranties about any third-party service
              and is not responsible for any third-party content, conduct,
              or practices, including how a third party handles data we
              hand off to it when you click a waypoint, follow a redirect,
              or sign in.
            </p>

            <h3>7. Open source and intellectual property</h3>
            <p>
              The Aturi source code is licensed under the GNU General Public
              License version 3 or later. You may inspect, fork, modify, and
              redistribute the source code subject to that license. The
              license to the source code is separate from this Agreement;
              this Agreement governs only your use of the hosted Service we
              operate at aturi.to.
            </p>
            <p>
              All rights, title, and interest in and to the Service,
              including all related intellectual property rights, are and
              will remain the exclusive property of Aturi and its
              contributors. Nothing in this Agreement transfers any such
              rights to you, except the limited, revocable, non-exclusive,
              non-transferable license to access and use the Service in
              accordance with this Agreement.
            </p>
            <p>
              The names &ldquo;aturi&rdquo; and &ldquo;aturi.to&rdquo; and
              any associated logos or marks are the property of their owner
              and may not be used to imply endorsement of, or affiliation
              with, any third-party fork, product, or service without prior
              written permission. Forks must comply with the attribution and
              licensing terms set out in the source repository.
            </p>

            <h3>8. Copyright and DMCA-style notices</h3>
            <p>
              Because Aturi does not host atproto content and acts only as a
              client and router, takedown requests for underlying records
              must be directed to the operator of the PDS, AppView, or other
              service that hosts or surfaces the record in question. If you
              believe a routing link or rendered page on aturi.to itself
              infringes your rights, you may send a notice to{' '}
              <a href={`mailto:${CONTACT_EMAIL}`}>
                {CONTACT_EMAIL}
              </a>{' '}
              that includes (i) identification of the work, (ii)
              identification of the aturi.to URL at issue, (iii) your
              contact information, (iv) a statement that you have a
              good-faith belief that the use is not authorized, (v) a
              statement, under penalty of perjury, that the information in
              your notice is accurate and that you are the rights holder or
              authorized to act on the rights holder&rsquo;s behalf, and
              (vi) your signature (physical or electronic). We may forward
              notices to relevant parties and take any action we deem
              appropriate.
            </p>

            <h3>9. Fees</h3>
            <p>
              The Service is currently provided free of charge. We reserve
              the right to introduce paid features in the future, but no
              charge will be incurred without your express consent.
            </p>

            <h3>10. Service availability and changes</h3>
            <p>
              The Service is provided on an as-available basis. We may
              modify, suspend, throttle, rate-limit, discontinue, or
              terminate the Service, any feature, any API, any waypoint, or
              any aspect of the Service at any time, with or without notice,
              and without liability. We do not guarantee any uptime,
              latency, response time, redirect success rate, or that the
              Service will be free of bugs, errors, or interruptions. We
              are not responsible for failures of third-party services on
              which the Service depends.
            </p>

            <h3>11. Termination and suspension</h3>
            <p>
              You may stop using the Service at any time. We may suspend or
              terminate your access, in whole or in part, at any time and
              for any reason, including suspected violations of this
              Agreement, suspected abuse, threats to the Service or other
              users, or to comply with applicable law. Sections of this
              Agreement that by their nature should survive termination
              (including, without limitation, sections on intellectual
              property, disclaimers, limitation of liability,
              indemnification, dispute resolution, and miscellaneous
              provisions) will survive.
            </p>

            <h3>12. Disclaimers</h3>
            <p className="fn-prose-legal">
              The Service, including all features, content, software, and
              data made available through it, is provided &ldquo;AS IS&rdquo;
              and &ldquo;AS AVAILABLE,&rdquo; with all faults and without
              warranty of any kind. To the maximum extent permitted by
              applicable law, Aturi and its contributors, affiliates, and
              service providers disclaim all warranties, whether express,
              implied, statutory, or otherwise, including any warranties of
              merchantability, fitness for a particular purpose, title,
              quiet enjoyment, accuracy, non-infringement, and any
              warranties arising from course of dealing, course of
              performance, or usage of trade.
            </p>
            <p className="fn-prose-legal">
              Without limiting the foregoing, Aturi does not warrant that
              the Service will be uninterrupted, secure, timely, accurate,
              or error-free; that defects will be corrected; that any
              content (including atproto records, links, and waypoints) is
              accurate, complete, lawful, or reliable; that any third-party
              service or destination is safe, available, or trustworthy;
              that data stored in your repository will be preserved or
              recoverable; or that any redirect, link rewrite, or auto-fill
              will produce the intended result.
            </p>
            <p>
              You assume sole responsibility and all risk arising from your
              use of the Service. Some jurisdictions do not allow the
              exclusion of certain warranties, so some of the above
              exclusions may not apply to you. In that case, any implied
              warranties are limited to the shortest period permitted by
              law.
            </p>

            <h3>13. Limitation of liability</h3>
            <p className="fn-prose-legal">
              To the maximum extent permitted by applicable law, in no event
              will Aturi or its contributors, affiliates, officers,
              directors, employees, agents, suppliers, or licensors be
              liable for any indirect, incidental, special, consequential,
              exemplary, or punitive damages, or for any loss of profits,
              revenue, goodwill, use, data (including loss or corruption of
              records in your repository), substitute goods or services, or
              other intangible losses, arising out of or related to this
              Agreement or the Service, whether based in contract, tort
              (including negligence), strict liability, statute, or any
              other legal theory, and whether or not Aturi has been advised
              of the possibility of such damages.
            </p>
            <p className="fn-prose-legal">
              To the maximum extent permitted by applicable law, the
              aggregate liability of Aturi and its contributors, affiliates,
              officers, directors, employees, agents, suppliers, and
              licensors arising out of or related to this Agreement or the
              Service will not exceed the greater of (a) the amount you
              have paid to Aturi in the twelve (12) months preceding the
              event giving rise to the claim, and (b) fifty US dollars
              (US$50.00).
            </p>
            <p>
              The exclusions and limitations in this section apply
              regardless of the cause of action or the form of damages
              sought, and survive any failure of essential purpose of any
              limited remedy. Some jurisdictions do not allow the exclusion
              or limitation of certain damages, so these limitations may
              not fully apply to you; in such jurisdictions, the liability
              of Aturi is limited to the smallest extent permitted by law.
            </p>

            <h3>14. Indemnification</h3>
            <p>
              You agree to defend, indemnify, and hold harmless Aturi and
              its contributors, affiliates, officers, directors, employees,
              and agents from and against any and all claims, demands,
              actions, liabilities, losses, damages, judgments, settlements,
              costs, and expenses (including reasonable attorneys&rsquo;
              fees and disbursements) arising out of or related to:
              (a) your access to or use of the Service; (b) your content or
              any actions you take through the Service, including any
              records you create, update, or delete in your repository;
              (c) your violation of this Agreement; (d) your violation of
              any law or any third party&rsquo;s rights; or (e) any
              third-party claim that your use of the Service caused harm to
              that third party. We reserve the right to assume the
              exclusive defense and control of any matter otherwise subject
              to indemnification by you, in which case you agree to
              cooperate with our defense.
            </p>

            <h3>15. Beta and experimental features</h3>
            <p>
              From time to time we may make available features that are
              identified as beta, preview, experimental, or otherwise not
              ready for general use. Such features are provided for
              evaluation purposes only, may be modified or removed at any
              time, are not subject to the same level of testing or
              support, and may behave unexpectedly. You use such features
              at your own risk.
            </p>

            <h3>16. Force majeure</h3>
            <p>
              Aturi will not be liable for any failure or delay in
              performance to the extent caused by events beyond its
              reasonable control, including acts of God, natural disasters,
              war, terrorism, civil unrest, governmental action, labor
              disputes, internet or telecommunications failures, denial-of-
              service attacks, outages of upstream services (including
              PDSes, AppViews, and infrastructure providers), or other
              similar events.
            </p>

            <h3>17. Changes to this Agreement</h3>
            <p>
              We may update this Agreement from time to time. The
              &ldquo;Last updated&rdquo; date at the top of this page
              indicates when this Agreement was last revised. Material
              changes will be made apparent through reasonable means (for
              example, a notice on the Service or in release notes). Your
              continued use of the Service after the revised Agreement
              takes effect constitutes your acceptance of the revised
              Agreement. If you do not agree to the revised Agreement, you
              must stop using the Service.
            </p>

            <h3>18. Dispute resolution and governing law</h3>
            <p>
              Before filing any formal action, you agree to first attempt to
              resolve any dispute informally by contacting us at{' '}
              <a href={`mailto:${CONTACT_EMAIL}`}>
                {CONTACT_EMAIL}
              </a>{' '}
              and providing a written description of the dispute, your
              contact information, and the relief sought. We will attempt
              in good faith to resolve the dispute within sixty (60) days
              of receipt.
            </p>
            <p>
              The parties have not selected an exclusive forum or governing
              law for disputes arising out of or related to this Agreement
              or the Service. Each party reserves all rights, remedies, and
              defenses available under any applicable law. Each party
              irrevocably waives, to the maximum extent permitted by
              applicable law, any right to participate in a class,
              collective, or representative action against the other party
              arising out of or related to this Agreement or the Service.
            </p>

            <h3>19. Miscellaneous</h3>
            <p>
              <strong>Entire agreement.</strong> This Agreement, together
              with any other terms expressly referenced in it (including
              the Extension Privacy Policy), constitutes the entire
              agreement between you and Aturi regarding the Service and
              supersedes all prior or contemporaneous understandings on
              that subject.
            </p>
            <p>
              <strong>Severability.</strong> If any provision of this
              Agreement is held to be invalid or unenforceable, that
              provision will be limited or eliminated to the minimum extent
              necessary, and the remaining provisions will remain in full
              force and effect.
            </p>
            <p>
              <strong>No waiver.</strong> Our failure to enforce any right
              or provision will not be deemed a waiver of that right or
              provision. Any waiver must be in writing and signed by us to
              be effective.
            </p>
            <p>
              <strong>Assignment.</strong> You may not assign or transfer
              this Agreement or any rights or obligations under it without
              our prior written consent. We may freely assign this
              Agreement, including to a successor in interest. Any
              prohibited assignment is null and void.
            </p>
            <p>
              <strong>No third-party beneficiaries.</strong> This Agreement
              does not create any third-party beneficiary rights.
            </p>
            <p>
              <strong>Relationship.</strong> Nothing in this Agreement
              creates any partnership, joint venture, employment, agency,
              or franchise relationship between you and Aturi.
            </p>
            <p>
              <strong>Notices.</strong> We may provide notices to you by
              posting on the Service or by sending to any email address you
              provide. You may send notices to us at{' '}
              <a href={`mailto:${CONTACT_EMAIL}`}>
                {CONTACT_EMAIL}
              </a>
              .
            </p>
            <p>
              <strong>Headings.</strong> Section headings are for
              convenience only and have no legal effect.
            </p>
          </section>

          {/* Privacy Policy */}
          <section>
            <h2>Privacy Policy</h2>

            <p>
              Aturi is designed to collect as little personal data as
              possible. This Privacy Policy explains what information we
              and our infrastructure providers process when you use the
              Service, why, and what your choices are. The Aturi browser
              extension is covered by its own dedicated{' '}
              <Link href={EXTENSION_PRIVACY_URL}>
                Extension Privacy Policy
              </Link>
              ; this section covers the web app and associated server-side
              features.
            </p>

            <h3>1. Information we collect</h3>
            <p>
              <strong>Anonymous analytics.</strong> We use Vercel Analytics
              to collect aggregate, anonymous usage statistics, which may
              include page views and visitor counts, referrer source,
              country-level location, and general device information
              (browser type, operating system, device type). Vercel
              Analytics does not use cookies and cannot track individual
              visitors across days or websites. Visitor data is anonymized
              using temporary daily identifiers that reset.
            </p>
            <p>
              <strong>Server logs.</strong> Our hosting and edge-compute
              provider (Vercel) may temporarily log standard request
              metadata to operate, secure, and debug the Service. This may
              include IP addresses, timestamps, request method and path,
              user agent, response status, and the originating geography
              of the request.
            </p>
            <p>
              <strong>OAuth and session data.</strong> We do not run an
              identity provider and we do not store your password. What
              happens to your tokens depends on which sign-in you used.
            </p>
            <p>
              With <strong>browser sign-in</strong>, Aturi acts as a public
              OAuth client: the handshake occurs between your browser and
              your PDS, and the access token, refresh token, DPoP key and
              session metadata are stored client-side in your
              browser&rsquo;s local storage (e.g., IndexedDB) and never
              transmitted to Aturi&rsquo;s servers. Signing out clears that
              local session in the browser you used.
            </p>
            <p>
              With <strong>backend sign-in</strong>, Aturi acts as a
              confidential OAuth client: the handshake occurs between
              Aturi&rsquo;s server and your PDS, and the tokens and DPoP
              key are held on our server, encrypted at rest, in a database
              operated by Supabase (see Sub-processors). Your browser holds
              only an opaque session identifier, which is not an atproto
              credential and cannot be used against your PDS. Requests you
              make to your own repository are relayed through
              Aturi&rsquo;s server, which therefore sees the content of
              those requests in transit; it does not retain them. We store,
              for each signed-in account: your DID, the encrypted tokens,
              the granted scopes, your PDS address, and one row per
              signed-in device recording when it was created and last used.
            </p>
            <p>
              <strong>Preferences and personalization.</strong> Non-sensitive
              preferences, including waypoint groups, per-group
              ordering, pinned/visible/hidden waypoints, custom waypoints
              you create (display name, domain, URL templates, supported
              record types), and other UI choices, are stored
              locally in your browser. If you are signed in, we also mirror
              those preferences as a record in your own PDS (NSID{' '}
              <code>to.aturi.actor.preferences</code>, rkey{' '}
              <code>self</code>) so they sync across your devices. The
              authoritative copy lives in your repository, under your
              control; we do not maintain a separate copy. Where your PDS
              supports atproto spaces and you grant the permission, the
              record is kept in a personal space that only your account can
              read. A space restricts who can read the record but does not
              encrypt it, so your PDS operator can still see it. Where spaces
              are not available, the record is public, like all ordinary
              atproto records, and may be visible to anyone with access to
              your PDS or relays that ingest your repository.
            </p>
            <p>
              <strong>Preferred clients declaration.</strong> If you are
              signed in and choose to publish one, the clients you declare
              (each one&rsquo;s web address, name, and link templates,
              optionally separate for mobile and desktop) are written as a
              record in your own PDS (NSID{' '}
              <code>to.aturi.client.declaration</code>, rkey{' '}
              <code>self</code>). The record is public by design: it is meant
              to be read by other apps, so it is never kept in a private
              space, even when your preferences are, and anyone with access
              to your PDS or relays that ingest your repository can read it. While you are
              signed in, the Service reads it from your PDS and keeps a copy
              in your browser&rsquo;s local storage, tied to your account, so
              auto-redirect can apply it before the page loads; that copy is
              removed when you sign out. Whether you are on a mobile or
              desktop device is determined in your browser from its user
              agent and is not sent to us. The authoritative copy lives in
              your repository, under your control; we do not maintain a
              separate copy.
            </p>
            <p>
              <strong>Atmosphere data.</strong> When you use Explore, view a
              landing page, request an OG image, or call the Resolve or
              oEmbed APIs, the Service may fetch records, identity
              documents (including PLC audit logs), blobs, profile data,
              backlink aggregates, reputation scores, and live commit
              streams from public atproto services (PDSes, the Bluesky
              AppView, the PLC directory, Constellation, cred.blue,
              Jetstream relays, and similar). That data is rendered or
              returned to you and is not stored by Aturi for any purpose
              other than fulfilling the request (subject to short-lived
              edge caching for performance). The identifiers (handles,
              DIDs, AT URIs) you supply are necessarily transmitted to the
              relevant third party so it can answer the query.
            </p>
            <p>
              <strong>Resolve API and oEmbed.</strong> When a third-party
              tool (such as a share sheet, an Apple Shortcut, or another
              app) calls the Resolve API or oEmbed endpoint with a URL or
              AT URI, that URL or URI and standard request metadata are
              processed in order to return a response. If a URL is
              provided and AT-URI detection in HTML is enabled, Aturi may
              fetch a limited portion of the page over HTTP(S) using a
              clearly identified user agent.
            </p>
            <p>
              <strong>Information you choose to send us.</strong> If you
              email us, file an issue in our public repository, or contact
              us through any other channel, we will process the
              information you provide so that we can respond.
            </p>
            <p>
              We do not use tracking pixels, advertising SDKs, third-party
              advertising cookies, fingerprinting, session replay, or
              behavioral profiling on the Service.
            </p>

            <h3>2. How we use information</h3>
            <p>Information processed in connection with the Service is used to:</p>
            <ul>
              <li>Operate, maintain, secure, and improve the Service;</li>
              <li>
                Resolve, route, and render Atmosphere content you (or your
                recipients) request;
              </li>
              <li>
                Sync your preferences to and from your own PDS, and publish
                and read your preferred clients declaration there, when you
                are signed in;
              </li>
              <li>
                Detect, prevent, and respond to abuse, fraud, security
                incidents, and violations of this Agreement;
              </li>
              <li>
                Understand aggregate usage trends to inform product
                decisions;
              </li>
              <li>Comply with applicable law and respond to lawful requests.</li>
            </ul>
            <p>
              We do not sell, rent, or trade your personal information. We
              do not share your information with third parties for their
              own marketing purposes. We do not use your information to
              train machine-learning models.
            </p>

            <h3>3. Legal bases (EEA/UK users)</h3>
            <p>
              If you are located in the European Economic Area, the United
              Kingdom, or a jurisdiction with similar law, our legal bases
              for processing your personal data are: (a) our legitimate
              interests in operating, securing, and improving the Service
              and preventing abuse; (b) performance of a contract with you
              (this Agreement); and (c) compliance with our legal
              obligations.
            </p>

            <h3>4. Cookies and local storage</h3>
            <p>
              Aturi does not use cookies for tracking or advertising.
              Vercel Analytics is cookieless. The Service does use your
              browser&rsquo;s local storage technologies (such as
              localStorage and IndexedDB) to remember your preferences,
              to keep a copy of your published preferred clients
              declaration while you are signed in, and, with browser
              sign-in, to hold the OAuth session and the DPoP key bound to
              it.
            </p>
            <p>
              Backend sign-in additionally sets cookies, none of which are
              used for tracking: a session cookie holding an opaque
              identifier (not an atproto credential), readable only by the
              server; a short-lived cookie during sign-in that ties the
              authorization to the browser that started it, which is what
              stops a third party from completing a sign-in on your behalf;
              and a non-secret marker that simply says a session probably
              exists, so signed-out visitors are not made to wait on a
              server check. You can clear all of this at any time via your
              browser&rsquo;s site-data controls; doing so will sign you out
              and reset your local preferences.
            </p>

            <h3>5. Where information is processed</h3>
            <p>
              The Service is hosted on Vercel&rsquo;s global edge
              infrastructure, and requests are typically served from the
              region closest to you. As a result, information may be
              processed in countries other than your own, including the
              United States. If you access the Service from outside the
              country where our infrastructure providers operate, you
              consent to the transfer and processing of information in
              those countries, which may have different data protection
              laws than your own.
            </p>

            <h3>6. Sub-processors and third parties</h3>
            <p>
              We rely on a set of third parties to operate the Service:
            </p>
            <ul>
              <li>
                <strong>Vercel</strong>: hosting, edge functions, and
                anonymous analytics.
              </li>
              <li>
                <strong>Bluesky AppView</strong> (
                <code>public.api.bsky.app</code>): resolving handles
                and DIDs, fetching public profile and post data.
              </li>
              <li>
                <strong>PLC directory</strong> (<code>plc.directory</code>): DID document and identity-audit-log lookups.
              </li>
              <li>
                <strong>Constellation</strong> (
                <code>constellation.microcosm.blue</code>):
                third-party backlink index.
              </li>
              <li>
                <strong>cred.blue</strong> (<code>api.cred.blue</code>):
                third-party reputation/score API.
              </li>
              <li>
                <strong>Jetstream relays</strong> (e.g.,{' '}
                <code>jetstream2.us-east.bsky.network</code>): live
                public-commit firehose used to render Explore live feeds.
              </li>
              <li>
                <strong>Your PDS and identity authority</strong>:
                authentication, repository reads and writes, blob uploads.
              </li>
              <li>
                <strong>Other public atproto services</strong>: relays,
                AppViews, and other public endpoints that may be queried to
                render Explore, OG images, oEmbed, and Resolve responses.
              </li>
              <li>
                <strong>Third-party Atmosphere clients and waypoints</strong>:{' '}
                the destinations you (or your recipients) choose to
                open links in. We do not control these services.
              </li>
              <li>
                <strong>Browser web stores and OS vendors</strong> (Google,
                Mozilla, Apple): distribute the extension and,
                depending on your settings, may sync extension storage
                across your devices.
              </li>
            </ul>
            <p>
              Each of these parties is subject to its own privacy policy
              and terms. We have no control over their practices.
            </p>

            <h3>7. Data retention</h3>
            <p>
              <strong>Server logs.</strong> Operational logs are retained
              for a maximum of 30 days, except where a longer period is
              required for security, abuse investigation, or legal
              compliance.
            </p>
            <p>
              <strong>Anonymous analytics.</strong> Aggregate analytics may
              be retained indefinitely; this data does not identify
              individual visitors.
            </p>
            <p>
              <strong>Preferences and declarations.</strong> Preferences
              mirrored to your PDS, and any preferred clients declaration
              you publish, persist until you delete the record; the local
              copy of your declaration persists in your browser until you
              sign out or clear your browser data.
            </p>
            <p>
              <strong>Browser sign-in.</strong> Session data persists in
              your browser until you sign out or clear your browser data.
              Nothing is retained on our servers.
            </p>
            <p>
              <strong>Backend sign-in.</strong> Server-side records are
              swept every fifteen minutes and retained as follows:
              in-progress sign-in state for ten minutes; a device session
              for 30 days from its last use, so an actively used session
              does not expire; the OAuth tokens themselves until you sign
              out everywhere, or until 90 days without use, whichever comes
              first. Ending a device session or signing out everywhere
              deletes the corresponding rows immediately; signing out
              everywhere also revokes our access at your PDS.
            </p>
            <p>
              <strong>Atmosphere data.</strong> The Service does not
              persist atproto records, blobs, or identity documents fetched
              from upstream services beyond what is required to serve the
              request and apply short-lived edge cache.
            </p>

            <h3>8. Security</h3>
            <p>
              We use commercially reasonable technical and organizational
              measures to protect the Service, including transport
              encryption (HTTPS), DPoP-bound OAuth tokens, envelope
              encryption of stored tokens under a key held outside the
              database, storage of session identifiers only as hashes, and
              the principle of minimum data collection. No system is perfectly
              secure, however, and we cannot guarantee that the Service
              will be free of unauthorized access. You are responsible for
              keeping your atproto credentials and the device(s) on which
              you use the Service secure.
            </p>

            <h3>9. Your rights</h3>
            <p>
              Because we collect very little personal data on our own
              infrastructure, the practical scope of access, correction, or
              deletion requests is limited. Subject to applicable law, you
              may have the right to (a) confirm whether we process personal
              data about you, (b) access a copy of that data, (c) request
              correction or deletion of that data, (d) object to or
              restrict certain processing, (e) request portability, and
              (f) lodge a complaint with a supervisory authority. To
              exercise these rights, contact{' '}
              <a href={`mailto:${CONTACT_EMAIL}`}>
                {CONTACT_EMAIL}
              </a>
              . Many requests, especially those relating to records
              in your atproto repository, are best made directly to
              your PDS, since that is where the authoritative copy of your
              data lives.
            </p>
            <p>
              California residents may have additional rights under the
              California Consumer Privacy Act (CCPA) and the California
              Privacy Rights Act (CPRA), including the right to know,
              delete, correct, and opt out of certain processing. We do
              not sell or share personal information as defined by those
              laws. To submit a request, use the contact address above.
              We will not discriminate against you for exercising your
              rights.
            </p>

            <h3>10. Children&rsquo;s privacy</h3>
            <p>
              The Service is not directed to children under 13 (or the
              minimum age of digital consent in your jurisdiction, if
              higher), and we do not knowingly collect personal information
              from children. If you believe a child has provided us with
              personal information, please contact{' '}
              <a href={`mailto:${CONTACT_EMAIL}`}>
                {CONTACT_EMAIL}
              </a>{' '}
              and we will take appropriate steps to delete it.
            </p>

            <h3>11. Do Not Track</h3>
            <p>
              Aturi does not perform cross-site behavioral tracking and
              therefore does not respond differently to Do Not Track
              signals.
            </p>

            <h3>12. Browser extension</h3>
            <p>
              The Aturi browser extension is covered by its own dedicated
              privacy policy. Please see the{' '}
              <Link href={EXTENSION_PRIVACY_URL}>
                Extension Privacy Policy
              </Link>{' '}
              for the full description of what the extension stores, what
              network requests it makes, and what permissions it uses.
            </p>

            <h3>13. Changes to this Privacy Policy</h3>
            <p>
              We may update this Privacy Policy from time to time. Changes
              will be reflected on this page with an updated &ldquo;Last
              updated&rdquo; date. Material changes will be made apparent
              through reasonable means.
            </p>
          </section>

          {/* Contact */}
          <section>
            <h2>Contact</h2>
            <p>
              Questions, legal notices, privacy requests, abuse reports, or
              other concerns about Aturi can be sent to{' '}
              <a href={`mailto:${CONTACT_EMAIL}`}>
                {CONTACT_EMAIL}
              </a>
              . You can also file a public issue in our{' '}
              <a
                href={ISSUES_URL}
                target="_blank"
                rel="noopener noreferrer"
              >
                source repository
              </a>{' '}
              or reach the maintainer on Bluesky at{' '}
              <a
                href={BSKY_PROFILE_URL}
                target="_blank"
                rel="noopener noreferrer"
              >
                @atpota.to
              </a>
              . The source code is available under GPL v3 at{' '}
              <a
                href={REPO_URL}
                target="_blank"
                rel="noopener noreferrer"
              >
                github.com/atpota-to/aturi
              </a>
              .
            </p>
          </section>
        </article>
      </div>
    </div>
  );
}
