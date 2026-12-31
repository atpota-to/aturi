# Graph analysis

Scripts that describe the communities in a social graph sample (the Social graph explorer's, `public/samples/graph/<id>.json`): what each community posts about and in what tone, how active it is, how much of its talk stays inside it, which accounts outside the sample it follows, and what else sets it apart from the rest.

They write two things:

- `public/samples/graph/<id>-portraits.json`, the short portraits the explorer's side panel shows under a picked community. Committed. Group figures only (`src/lib/networkPortraits.ts` says what a portrait holds).
- `report.md` in the cache folder, the long version: every measure for every community, and how well the two tone raters agree. Not committed.

Everything they read about the accounts goes into a cache folder outside git, `.graph-cache/<id>/` by default (ignored), or wherever `--cache` points. It holds each account's recent posts, likes and follows and the ratings of its posts. None of it belongs in the repository, and none of it is published.

## Running it

Node 22.6 or later. The analysis imports the explorer's own TypeScript (`buildView` and `communityLevels`, so a community called A2 here is the A2 the map shows), which Node runs by stripping the types. Before Node 22.18 that needs the flag shown; later versions accept it and ignore it.

```sh
SAMPLE=public/samples/graph/simcluster.json
NODE="node --experimental-strip-types --disable-warning=MODULE_TYPELESS_PACKAGE_JSON"

# 1. Read each account's profile, PLC history, repo collections, the last 90
#    days of posts and likes, and its follows. About an hour for 537 accounts.
#    A rerun fetches only what is missing.
node scripts/graph-analysis/gather.mjs $SAMPLE

# 2. Draw posts for the tone ratings (up to 20 per account), in batches.
node scripts/graph-analysis/tone-sample.mjs $SAMPLE

# 3. Rate them (below), then write the portraits and the report.
$NODE scripts/graph-analysis/portraits.mjs $SAMPLE
$NODE scripts/graph-analysis/report.mjs $SAMPLE
```

Steps 1 and 2 need the network (public endpoints, signed out, paced to stay inside the AppView's limits). Step 3 works offline, apart from looking up the handles and follower counts of outside accounts it is about to name.

## Rating tone and topics

`tone-sample.mjs` writes the posts to rate as JSON lines under `tone/batches/round-N/`: `batch_1.jsonl` and on, plus `check.jsonl`, a few hundred of the same posts for a second rater. Each line has an opaque id, the kind of post and its text; the key that ties an id to an account stays in `tone/key.json` and is never shown to a rater. Batches mix every community in random order.

Give each batch and `tone-rubric.md` to a language model, and save what it returns, one JSON line per post, as `tone/ratings/round-N-batch_K.jsonl`. Give `check.jsonl` to a different model and save its answers as `tone/ratings/round-N-check.jsonl`. Every file whose name does not end in `check.jsonl` counts as the first rater's; the reports check every line against the rubric's scales and drop any that do not fit.

No rating script ships here: the ratings in the built-in sample's cache were made by model agents reading the batches directly. Running the sampler again tops the sample up with a new round and never redraws a post already rated.

How far to trust the ratings: on the built-in sample, the two raters gave the same warmth for 82% of 700 shared posts and were within one step for 99% (weighted κ 0.79). Both rated community A warmer than B and C by about 0.3, and B and C within 0.03 of each other. That supports comparing groups of dozens of accounts. It does not make any single post's rating, or a gap of a few hundredths, meaningful.

## What is compared, and how

- Every figure counts accounts, not posts: an account's posts are summarised first (a median, a share), so a heavy poster counts once.
- The file's own communities are compared with the rest of the view; a finer community with the rest of the one it sits in.
- Numbers use a Mann–Whitney test, yes-or-no measures a two-proportion test, and sets (follows, words, domains, apps) log-odds with an informative prior (Monroe, Colaresi and Quinn 2008). Each gives a z score, and the outputs mark |z| ≥ 3. With this many comparisons some |z| near 2 turn up by chance.
- Words, link domains and hashtags come from a seeded sample of 100 posts per account, counted where an account uses one in at least two of them.
- Time zones are guessed from the six quietest hours of an account's posting, taken as about 1am to 7am local.

## Privacy

The portraits name no account in the sample and quote no post. They name outside accounts only with 500 or more followers (`NAMED` in `compare.mjs`); a smaller one appears as "an account with N followers". A word or link domain is listed only when several of a community's accounts use it. The report in the cache folder is less strict (it lists words and domains with counts) and stays there.

## Files

| File | What it does |
| --- | --- |
| `gather.mjs` | Reads the accounts into the cache |
| `tone-sample.mjs` | Draws posts to rate; `tone-rubric.md` is how to rate them |
| `accounts.mjs` | Per-account measures from the cache; the communities, from the explorer's code |
| `compare.mjs` | Group comparisons, tone, agreement, names for outside accounts |
| `portraits.mjs` | Writes the committed portraits |
| `report.mjs` | Writes the long report into the cache folder |
| `lib.mjs` | Arguments, cache files, paced requests, text handling, statistics |
