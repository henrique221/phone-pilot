<!--
Instagram guide for borges-android (the post_guide tool and the scheduled poster).

UNTESTED: written from the Instagram Android app's usual layout and the borges-android tools; it has never posted
from a phone. Instagram has no share screen for feed posts (only Direct), so the post goes through the app's own
create button, and the caption is typed: printable ASCII only. The scheduled poster refuses captions with other
characters before it starts.

Check first, with a rehearsal: where the create button is ("+" at the top or in the bottom bar); how the gallery's
album menu ("Recents") shows the album; how multiple selection works and in which order it keeps the photos;
whether a single video is turned into a reel; the caption field and the share button; that type puts line breaks
in the caption; how a discarded post is confirmed. Then fix the steps below and remove this note's UNTESTED line
from your copy.
-->
# Post on {{network}} from the phone

Phone: {{phone}}. App: {{package}}. Account: {{account}}.

{{author_rule}}

{{caption_rule}}

Labels are quoted in English, then in Portuguese after a slash; the app may show either.

## Steps

1. Call status. Stop with status "blocked" if the phone is missing or unauthorized, or sits on the lock screen.

2. Check the account. Open package={{package}} with fresh=true and wait for the feed. Tap the profile tab (your photo at the bottom right): the username shows at the top. If it is not the account the author rule asks for, tap the username, choose that account in the list and check the profile again. If the account is not listed, stop with status "failed".

3. Check the post is not out yet. On the profile grid, open the newest post and read the start of its caption (snapshot; screenshot and zoom when the text does not show). If it starts with the post's first line, stop with status "already_posted". Press back to the profile.

4. Put the post's photos or videos in the gallery: push_media with paths (the absolute paths on the PC, in posting order) and clear=true. They land in the album "{{album}}", the last one newest. A post without media cannot go out on Instagram: stop with status "failed".

5. Start the post: tap the create button ("+", "New post" / "Nova publicação") and pick "Post" / "Publicação" in the bottom tabs (POST, STORY, REEL). For a single video the app may say it will be shared as a reel: accept that.

6. Pick the media. Open the album menu at the top of the gallery ("Recents" / "Recentes") and choose "{{album}}"; if there is no such album, the newest items are the files you pushed, the last pushed first. For more than one file, turn on multiple selection first ("Select multiple" / "Selecionar vários"). Before selecting, take a screenshot and zoom: the count and the kind (photo or video) must match the post's files. Select them in posting order and check the numbers on them follow that order. Tap "Next" / "Avançar" through the edit screens without changing filters, crops, music or text.

7. Write the caption: on the last screen, type into the caption field ("Write a caption..." / "Escreva uma legenda...") with the whole post as text, using ref to tap the field first. Read it back (snapshot, or screenshot and zoom): it must be the post exactly, first line to last. Leave tagging, location, music, the AI label and the sharing toggles (Facebook, Threads) as the app has them.

8. Check before the final button. The account is the right one (step 2), the media are exactly the post's files in order, and the caption is exact. If anything differs, discard the post and stop with status "failed".

9. The final button is "Share" / "Compartilhar" (or a check mark at the top right). {{final_step}}

10. Confirm. Wait up to 90 seconds for the upload ("Posting" / "Publicando" or a progress bar on the feed) to finish. Open the profile and the newest post in the grid: its caption must start with the post's first line. Then do the cleanup from the rules and stop with status "posted", or "failed" if it is not there after two minutes, saying what you saw.

To discard: press back through the screens; when the app asks, choose "Discard" / "Descartar", never "Save draft" / "Salvar rascunho".

## Rules

{{common_rules}}

## Final status

Finish with exactly one of these:
- "posted": you published it and saw it first in the profile grid with the right caption.
- "already_posted": it was already out in step 3, so you published nothing.
- "rehearsed": a rehearsal; the post is discarded and nothing was published.
- "failed": something went wrong or did not match; say what you saw. Nothing was published, or you could not confirm it.
- "blocked": the phone could not be used (missing, unauthorized, locked or busy) or the app is not installed.
