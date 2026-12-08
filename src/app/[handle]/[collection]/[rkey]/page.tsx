import { Metadata } from 'next';
import { Suspense } from 'react';
import { redirect, notFound } from 'next/navigation';
import WaypointPicker from '@/components/WaypointPicker';
import AutoRedirect from '@/components/AutoRedirect';
import AutoRedirectGate from '@/components/AutoRedirectGate';
import PostPreview from '@/components/PostPreview';
import PostPreviewSkeleton from '@/components/PostPreviewSkeleton';
import WaypointPickerSkeleton from '@/components/WaypointPickerSkeleton';
import RecordPreview from '@/components/RecordPreview';
import ScrollIndicator from '@/components/ScrollIndicator';
import Header from '@/components/Header';
import NotFoundPanel from '@/components/NotFoundPanel';
import { parseURI, getDisplayName } from '@/utils/uriParser';
import { fetchRecordData, resolveDidToHandle, resolveHandle, resolveHandleStatus } from '@/lib/pageData';
import { buildPostMetadata, buildPostJsonLd } from '@/utils/postMetadata';
import { serializeJsonLd } from '@/utils/sanitize';
import { buildAtTagsMetadata } from '@/utils/atproto/atTags';
import { buildRecordCanonical } from '@/utils/canonicalUrl';
import { getSiteUrl } from '@/lib/config';
import { hasRecordShareFields, readRecordShareFields } from '@/utils/recordShareFields';
import { getMarginLexiconType, getMarginLexiconDisplayName, getMarginLexiconDescription } from '@/utils/marginLexicons';
import {
  MarginAnnotationPreview,
  MarginBookmarkPreview,
  MarginHighlightPreview,
  MarginCollectionPreview,
  MarginCollectionItemPreview,
  MarginReplyPreview,
  MarginLikePreview,
} from '@/components/margin';

type Props = {
  params: Promise<{ handle: string; collection: string; rkey: string }>;
};

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { handle: rawHandle, collection: rawCollection, rkey: rawRkey } = await params;
  let handle = decodeURIComponent(rawHandle);
  const collection = decodeURIComponent(rawCollection);
  const rkey = decodeURIComponent(rawRkey);
  
  // If handle starts with @, strip it for resolution
  if (handle.startsWith('@')) {
    handle = handle.slice(1);
  }
  
  try {
    const resolvedDid = await resolveHandle(handle);
    if (!resolvedDid) {
      return {
        title: 'Record not found - aturi.to',
        description: 'Tour the Atmosphere',
      };
    }

    // Parse and fetch record data
    parseURI(handle, collection, rkey); // Validate URI format
    const recordData = await fetchRecordData(resolvedDid, collection, rkey);
    const displayHandle = handle.startsWith('did:') 
      ? await resolveDidToHandle(resolvedDid) || handle
      : handle;
    
    if (recordData) {
      let title = '';
      let description = '';
      let ogImageUrl = '';
      // Set when a record in an unknown collection follows the share
      // convention; asks the explore card to draw the record's own fields.
      let shareCardVersion = '';

      if (recordData.type === 'post' && recordData.data.thread[0]?.value.post) {
        const post = recordData.data.thread[0].value.post;
        return buildPostMetadata(post, { resolvedDid, collection, rkey });
      } else if (recordData.type === 'record') {
        const record = recordData.data;
        const marginLexiconType = getMarginLexiconType(collection);
        
        if (collection === 'app.bsky.graph.list' || collection.endsWith('.list')) {
          title = record.value?.name 
            ? `${record.value.name}: Atmosphere List by @${displayHandle}`
            : `Atmosphere List by @${displayHandle}`;
          description = record.value?.description 
            ? record.value.description.slice(0, 160)
            : 'View this list in your preferred Atmosphere client';
          
          const ogUrl = new URL('/api/og/list', getSiteUrl());
          ogUrl.searchParams.set('handle', resolvedDid);
          ogUrl.searchParams.set('rkey', rkey);
          ogImageUrl = ogUrl.toString();
        } else if (marginLexiconType) {
          // Custom metadata for margin lexicons
          const lexiconDisplayName = getMarginLexiconDisplayName(collection);
          const lexiconDescription = getMarginLexiconDescription(collection);
          
          switch (marginLexiconType) {
            case 'at.margin.annotation':
              title = record.value?.target?.title
                ? `Annotation on "${record.value.target.title}" by @${displayHandle}`
                : `Annotation by @${displayHandle}: View on Aturi`;
              description = record.value?.body?.value
                ? record.value.body.value.slice(0, 160)
                : lexiconDescription;
              break;
            case 'at.margin.bookmark':
              title = record.value?.title
                ? `Bookmark: ${record.value.title} by @${displayHandle}`
                : `Bookmark by @${displayHandle}: View on Aturi`;
              description = record.value?.description
                ? record.value.description.slice(0, 160)
                : record.value?.source || lexiconDescription;
              break;
            case 'at.margin.highlight':
              title = record.value?.target?.title
                ? `Highlight on "${record.value.target.title}" by @${displayHandle}`
                : `Highlight by @${displayHandle}: View on Aturi`;
              description = record.value?.target?.selector?.exact
                ? record.value.target.selector.exact.slice(0, 160)
                : lexiconDescription;
              break;
            case 'at.margin.collection':
              title = record.value?.name
                ? `${record.value.name}: Margin Collection by @${displayHandle}`
                : `Margin Collection by @${displayHandle}`;
              description = record.value?.description
                ? record.value.description.slice(0, 160)
                : lexiconDescription;
              break;
            case 'at.margin.reply':
              title = `Reply by @${displayHandle}: View on Aturi`;
              description = record.value?.text
                ? record.value.text.slice(0, 160)
                : lexiconDescription;
              break;
            case 'at.margin.like':
            case 'at.margin.collectionItem':
              title = `${lexiconDisplayName} by @${displayHandle}: View on Aturi`;
              description = lexiconDescription;
              break;
            default:
              title = `${lexiconDisplayName} by @${displayHandle}: View on Aturi`;
              description = lexiconDescription;
          }
        } else {
          // Generic record type. An app can name and picture its own records
          // with a top-level title, description and thumbnail (see
          // utils/recordShareFields); the rest get the generic text and card.
          const collectionName = collection.split('.').pop() || collection;
          const share = readRecordShareFields(record.value);
          title = share.title
            ? `${share.title.length > 100 ? `${share.title.slice(0, 99).trimEnd()}…` : share.title} by @${displayHandle}`
            : `${collection} record by ${displayHandle} (@${displayHandle}): View on Aturi`;
          description = share.description
            ? share.description.slice(0, 160)
            : `View this ${collectionName} record in your preferred Atmosphere client`;
          if (hasRecordShareFields(share)) shareCardVersion = record.cid || '1';
        }

        // Everything that isn't a post or a list — margin annotations, lexicon
        // schemas, any custom collection — used to ship no og:image at all, so
        // sharing one produced a bare text unfurl. Fall back to the record card,
        // which names the handle and the NSID.
        if (!ogImageUrl) {
          const ogUrl = new URL('/api/og/explore', getSiteUrl());
          ogUrl.searchParams.set('repo', resolvedDid);
          ogUrl.searchParams.set('collection', collection);
          ogUrl.searchParams.set('rkey', rkey);
          ogUrl.searchParams.set('context', 'link');
          if (shareCardVersion) ogUrl.searchParams.set('cid', shareCardVersion);
          ogImageUrl = ogUrl.toString();
        }
      }

      return {
        title,
        description,
        // Served at both `/{handle}/{collection}/{rkey}` and the canonical
        // `/profile/...` form, with either a handle or a DID in the first
        // segment. Point them all at the DID form so crawlers collapse the
        // spellings into one page — the record URL space is unbounded, so
        // leaving the duplicates unconsolidated multiplies crawl volume.
        // (Posts return early via `buildPostMetadata`, which sets its own.)
        alternates: {
          canonical: buildRecordCanonical(resolvedDid, collection, rkey),
        },
        openGraph: {
          title,
          description,
          type: 'article',
          images: ogImageUrl ? [
            {
              url: ogImageUrl,
              width: 1200,
              height: 630,
              alt: title,
            },
          ] : undefined,
        },
        twitter: {
          card: 'summary_large_image',
          title,
          description,
          images: ogImageUrl ? [ogImageUrl] : undefined,
        },
        // AT Tags (https://tangled.org/chrisshank.com/at-tags/): this page
        // renders the record at `at://{did}/{collection}/{rkey}`, authored by
        // {did}, so declare both for extensions/crawlers/verifiers.
        other: buildAtTagsMetadata({
          canonical: `at://${resolvedDid}/${collection}/${rkey}`,
          author: `at://${resolvedDid}`,
        }),
      };
    }
  } catch (error) {
    console.error('Error generating metadata:', error);
  }

  return {
    title: `Record: View on Aturi`,
    description: 'Tour the Atmosphere',
  };
}

async function RecordContent({
  handle,
  collection,
  rkey,
  resolvedDid,
}: {
  handle: string;
  collection: string;
  rkey: string;
  // Resolved by RecordPage before streaming starts. Null only when the
  // resolver was unreachable — a handle that definitively doesn't exist
  // has already become a 404 by the time this renders.
  resolvedDid: string | null;
}) {
  try {
    const parsedData = parseURI(handle, collection, rkey);
    
    if (parsedData.error) {
      return (
        <>
          <Header compact />
          <div className="container-narrow" style={{ padding: '0 2rem 4rem', textAlign: 'center' }}>
            <h1 style={{ marginBottom: '1rem', color: 'var(--text-primary)' }}>Error</h1>
            <p style={{ color: 'var(--text-secondary)' }}>{parsedData.error}</p>
          </div>
        </>
      );
    }

    if (!resolvedDid) {
      return (
        <>
          <Header compact />
          <div className="container-narrow waypoint-page">
            <NotFoundPanel
              eyebrow="Couldn’t resolve"
              headline="That handle didn’t resolve."
              body={`No account found for “${handle}”. Check the spelling, or try a DID or an at:// URI below.`}
              initialQuery={handle}
            />
          </div>
        </>
      );
    }

    const resolvedHandle = handle.startsWith('did:')
      ? await resolveDidToHandle(resolvedDid) || handle
      : handle;

    const recordData = await fetchRecordData(resolvedDid, collection, rkey);

    if (parsedData.type === 'unknown') {
      return (
        <>
          <Header compact />
          <div className="container-narrow" style={{ padding: '0 2rem 4rem', textAlign: 'center' }}>
            <h1 style={{ marginBottom: '1rem', color: 'var(--text-primary)' }}>Error</h1>
            <p style={{ color: 'var(--text-secondary)' }}>Invalid or unsupported URI</p>
          </div>
        </>
      );
    }

    // Determine if this is a margin lexicon with custom preview
    const marginLexiconType = getMarginLexiconType(collection);

    // Build JSON-LD for Bluesky posts so Apple LinkPresentation and search
    // engines can identify the page as a discussion forum posting.
    const post =
      recordData && recordData.type === 'post' && recordData.data.thread[0]?.value.post
        ? recordData.data.thread[0].value.post
        : null;
    const jsonLd = post ? buildPostJsonLd(post) : null;

    const postAtUri = post?.uri || '';

    return (
      <>
        <Header compact />
        <div className="container-narrow waypoint-page">
        {/* `handle` rather than `resolvedHandle`, so the gate resolves exactly
            the URL the pre-paint script did — the two halves must never send
            the same visitor to two different spellings of the same page. */}
        <AutoRedirectGate
          type={parsedData.type}
          handle={handle}
          did={resolvedDid}
          collection={collection}
          rkey={rkey}
        />

        {/* AT-URI alternate link, mirroring Bluesky's bskyweb template.
            React 19 hoists this to <head>. */}
        {postAtUri && <link rel="alternate" href={postAtUri} />}

        {jsonLd && (
          <script
            type="application/ld+json"
            dangerouslySetInnerHTML={{ __html: serializeJsonLd(jsonLd) }}
          />
        )}

        {recordData && (
          <div className="content-fade-in">
            {recordData.type === 'post' && recordData.data.thread[0]?.value.post && (
              <PostPreview 
                post={recordData.data.thread[0].value.post} 
                parent={recordData.data.parent}
              />
            )}
            {recordData.type === 'record' && (
              <>
                {/* Render custom margin preview if available */}
                {marginLexiconType === 'at.margin.annotation' && (
                  <MarginAnnotationPreview
                    record={recordData.data}
                    collection={collection}
                    handle={resolvedHandle}
                    rkey={rkey}
                  />
                )}
                {marginLexiconType === 'at.margin.bookmark' && (
                  <MarginBookmarkPreview
                    record={recordData.data}
                    collection={collection}
                    handle={resolvedHandle}
                    rkey={rkey}
                  />
                )}
                {marginLexiconType === 'at.margin.highlight' && (
                  <MarginHighlightPreview
                    record={recordData.data}
                    collection={collection}
                    handle={resolvedHandle}
                    rkey={rkey}
                  />
                )}
                {marginLexiconType === 'at.margin.collection' && (
                  <MarginCollectionPreview
                    record={recordData.data}
                    collection={collection}
                    handle={resolvedHandle}
                    rkey={rkey}
                  />
                )}
                {marginLexiconType === 'at.margin.collectionItem' && (
                  <MarginCollectionItemPreview
                    record={recordData.data}
                    collection={collection}
                    handle={resolvedHandle}
                    rkey={rkey}
                  />
                )}
                {marginLexiconType === 'at.margin.reply' && (
                  <MarginReplyPreview
                    record={recordData.data}
                    collection={collection}
                    handle={resolvedHandle}
                    rkey={rkey}
                  />
                )}
                {marginLexiconType === 'at.margin.like' && (
                  <MarginLikePreview
                    record={recordData.data}
                    collection={collection}
                    handle={resolvedHandle}
                    rkey={rkey}
                  />
                )}
                {/* Fall back to generic record preview if not a margin lexicon */}
                {!marginLexiconType && (
                  <RecordPreview 
                    record={recordData.data} 
                    collection={collection}
                    handle={resolvedHandle}
                    rkey={rkey}
                  />
                )}
              </>
            )}
          </div>
        )}

        {/* The record fetch returns null for both a deleted/nonexistent record
            and a transient host failure, so this notice covers both honestly
            rather than silently showing the picker with no preview and no
            explanation. The picker still renders below — its client links work
            if the record exists elsewhere or the host recovers. */}
        {!recordData && (
          <div
            className="content-fade-in"
            style={{
              border: '1px solid var(--border-medium)',
              borderRadius: 'var(--radius-card)',
              background: 'var(--bg-secondary)',
              padding: '1rem 1.25rem',
              marginBottom: '1.5rem',
              color: 'var(--text-secondary)',
              fontSize: '0.9375rem',
              lineHeight: 1.5,
            }}
          >
            <strong style={{ color: 'var(--text-primary)' }}>
              Couldn&rsquo;t load a preview.
            </strong>{' '}
            The record may be deleted, or its server may be down. You can still
            open it below.
          </div>
        )}

        <WaypointPicker
          type={parsedData.type}
          handle={resolvedHandle}
          collection={collection}
          rkey={rkey}
          did={resolvedDid}
          displayName={post?.author.displayName?.trim() || getDisplayName(resolvedHandle, resolvedDid)}
        />

        {/* Floating scroll indicator overlay */}
        <ScrollIndicator />
        </div>
      </>
    );
  } catch (error) {
    console.error('Error loading record:', error);
    return (
      <>
        <Header compact />
        <div className="container-narrow" style={{ padding: '0 2rem 4rem', textAlign: 'center' }}>
          <h1 style={{ marginBottom: '1rem', color: 'var(--text-primary)' }}>Error</h1>
          <p style={{ color: 'var(--text-secondary)' }}>Error processing URI</p>
        </div>
      </>
    );
  }
}

export default async function RecordPage({ params }: Props) {
  const { handle: rawHandle, collection: rawCollection, rkey: rawRkey } = await params;
  let handle = decodeURIComponent(rawHandle);
  const collection = decodeURIComponent(rawCollection);
  const rkey = decodeURIComponent(rawRkey);

  // If handle starts with @, resolve to DID and redirect
  if (handle.startsWith('@')) {
    const cleanHandle = handle.slice(1);
    const resolvedDid = await resolveHandle(cleanHandle);
    
    if (resolvedDid) {
      // Redirect to canonical /profile/{did}/{collection}/{rkey} URL
      redirect(`/profile/${resolvedDid}/${collection}/${rkey}`);
    }
    
    // If resolution fails, continue with cleaned handle
    handle = cleanHandle;
  }

  // Resolve up front so a record path whose handle definitively doesn't
  // resolve returns a real HTTP 404 instead of a soft-404 (200 + app shell).
  // Every three-segment path matches this route, so without the guard an agent
  // probing /.well-known/mcp/manifest.json — or any other made-up path — gets a
  // 200 back and concludes the URL exists. A transient resolver outage is NOT a
  // 404: it falls through with a null DID to the retry panel in RecordContent.
  // Resolving here rather than inside the Suspense child is what lets the
  // status be set before streaming begins, mirroring /[handle] and the '@'
  // redirect above.
  const resolution = await resolveHandleStatus(handle);
  if (resolution.reason === 'not-found') {
    notFound();
  }

  // `parseURI` is synchronous and side-effect free, so the record type is
  // available here without waiting on the record fetch — which lets the
  // pre-paint script ship in the first flush, ahead of the Suspense boundary.
  const parsed = parseURI(handle, collection, rkey);

  return (
    <>
      {!parsed.error && (
        <AutoRedirect
          type={parsed.type}
          handle={handle}
          did={resolution.did ?? undefined}
          collection={collection}
          rkey={rkey}
        />
      )}
      <Suspense
        fallback={
          <>
            <Header compact />
            <div className="container-narrow waypoint-page">
              <div className="skeleton-container">
                <PostPreviewSkeleton />
              </div>
              <WaypointPickerSkeleton />
            </div>
          </>
        }
      >
        <RecordContent
          handle={handle}
          collection={collection}
          rkey={rkey}
          resolvedDid={resolution.did}
        />
      </Suspense>
    </>
  );
}


