# Awin catalog refresh

The daily refresh supports Enhanced JSONL feeds and Awin legacy CSV/gzip feeds. Legacy feed URLs are resolved from Awin's publisher feed list using the configured advertiser and feed IDs; discovering a feed never enables an advertiser.

## Configuration

Required authentication values:

- `AWIN_PUBLISHER_ID`: the numeric publisher ID (configured directly in the production workflow).
- `AWIN_API_TOKEN`: the Publisher API bearer token used for Enhanced JSONL feeds.
- `AWIN_DATA_FEED_KEY`: the separate product data-feed key used for the legacy feed list and legacy downloads.

`AWIN_LEGACY_FEED_URL_GIFTLAB` and `AWIN_LEGACY_FEED_URL_LOVE_IS_A_ROSE` remain optional emergency overrides. Overrides are accepted only when they match the configured feed ID, embed the configured data-feed key, and use Awin's trusted HTTPS product-download endpoint with CSV/gzip output.

To obtain the data-feed key:

1. Sign in to Awin and open **Toolbox > Create-a-Feed**.
2. Select a legacy feed, select all offered columns, choose CSV and gzip compression, and generate the download URL.
3. Copy only the value immediately after `apikey/` in that URL into `AWIN_DATA_FEED_KEY`. Do not store or log the complete URL.

The data-feed key is not the Publisher API token. Awin documents the feed-list endpoint as:

`https://ui.awin.com/productdata-darwin-download/publisher/{publisherId}/{datafeedsApiKey}/1/feedList`

## Running refreshes

Run all enabled advertisers (currently 14):

```sh
npm run awin:refresh
```

Run one configured advertiser:

```sh
npm run awin:refresh -- --advertiser=giftlab
```

In GitHub, open **Actions > Refresh Awin product catalog > Run workflow**. Leave `advertiser` blank for the complete enabled set, or enter a configured advertiser key/ID for one merchant.

The feed list is downloaded at most once per process and shared by all selected legacy advertisers. Each merchant still receives its own snapshot validation and atomic staged import. A failed download or validation records an isolated failed refresh attempt and leaves that merchant's active catalog unchanged.

An advertiser may configure multiple legacy feed IDs. Every feed is resolved and validated independently, then the gzip members are combined into one advertiser snapshot and activated by one catalog-pointer swap. Multi-feed external IDs are namespaced by feed ID, preventing collisions while recommendation-family deduplication can still collapse equivalent products. A partial multi-feed download or validation failure cannot replace the active catalog.

Legacy validation requires the configured advertiser ID, feed ID, English language, Awin legacy format, USD product currency, required CSV columns, valid stock state, and valid Awin affiliate tracking links. Download URLs are restricted to `https://productdata.awin.com` and credentials/URLs are redacted from diagnostics.

## Finalization and cleanup

Preparation is committed in bounded chunks and activation remains one atomic catalog-pointer transaction. Transient activation timeouts, deadlocks, lock timeouts, and serialization failures are retried without restaging products. The retention guard is evaluated against the active import's recorded validated count.

Staging and historical-snapshot cleanup happen only after activation. A cleanup failure records the refresh as `succeeded_with_warnings`, retaining the import ID, observation timestamp, fingerprint, and activation count. Cleanup is retried on the next successful refresh. Historical deletion is restricted to completed imports whose `catalog_active` flag is false; it cannot target the active catalog.

The production workflow remains serialized by its GitHub Actions concurrency group, has a five-hour job limit, and runs daily at `06:41 UTC`.

## Pending advertiser terms review

Fantastic Tees (`126623`), TideWe (`78182`), and GRABO (`129497`, feeds `118332` and `118395`) are configured with classification, matching, validation, and multi-feed safeguards but remain disabled. Before enabling them, review each joined programme's Awin terms for product-feed use, automated or AI-assisted recommendations, paid-search and promotional restrictions, and any content-specific restrictions. Smallable is not configured for import in this phase.
