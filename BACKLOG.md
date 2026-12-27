# Approved work

## R123 · Queue favorites in one tap

From Up next, replace the saved queue with all starred songs in one tap. Remove the need to open the browser, filter and add titles individually. Keep the browser and filters for individual picks. Follow PRODUCT.md and docs/ui-review.md.

- Place an accessible list-and-star icon beside Add to queue on the owner player. Distinguish it from starring the current song. Keep the header aligned, 44px targets, counts and Auto queue usable at 320 and 390px. No new modal.
- Replace upcoming manual and automatic saved picks with every playable favorite once, newest recordings first, regardless of filters or rating. Skip the current recording. Keep Auto queue from mixing in other songs during this set. Keep it easy to restore. Empty or unavailable favorites must leave the queue intact.
- Preserve current song, position, pause, pending generation and recovery. When idle start the first pick, with a clear Play action if blocked. Repeated taps never duplicate or restart a track. Provide a compact way to undo a replacement without shifting the layout. No generation, ratings, dismissal signals or favorite edits.
- Exercise long counts, zero, one and many stars, likes without stars, manual and automatic rows, pending jobs, removal, lock and guest isolation in both phone themes and desktop. Verify with fixtures and intercepted live data only. Leave real preferences untouched. Get independent review and send the candidate for phone review before release.
