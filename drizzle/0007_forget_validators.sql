-- Until 2.4.3 a check added at most 25 articles but saved the feed's validators, so the rest could
-- stay missing behind a 304. Forgetting them once makes the next check download the whole feed.
UPDATE `feeds` SET `etag` = NULL, `last_modified` = NULL;
