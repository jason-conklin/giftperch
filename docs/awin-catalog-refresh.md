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

Legacy validation requires the configured advertiser ID, feed ID, English language, Awin legacy format, USD product currency, required CSV columns, valid stock state, and valid Awin affiliate tracking links. Download URLs are restricted to `https://productdata.awin.com` and credentials/URLs are redacted from diagnostics.
