<!--
Threads guide for borges-android (the post_guide tool and the scheduled poster).

UNTESTED: written from the Threads Android app's usual layout and the borges-android tools; it has never posted
from a phone. The only thing checked is that the app lists
com.instagram.barcelona/.handleractivity.BarcelonaShareHandlerActivity among its text share screens.

Check first, with a rehearsal: that share_text opens the new-thread composer with the whole text; that the
composer shows the username you expect, and how to switch profiles when it does not; how the gallery button
shows the album; the label of the post button; how a discarded draft is confirmed. Then fix the steps below
and remove this note's UNTESTED line from your copy.
-->
# Post on {{network}} from the phone

Phone: {{phone}}. App: {{package}}. Account: {{account}}.

{{author_rule}}

{{caption_rule}}

Labels are quoted in English, then in Portuguese after a slash; the app may show either.

## Steps

1. Call status. Stop with status "blocked" if the phone is missing or unauthorized, or sits on the lock screen.

2. Check the account. Open package={{package}} with fresh=true and wait for the feed. Tap the profile tab (the person icon at the bottom right): the profile shows the signed-in username. If it is not the account the author rule asks for, switch profiles (long press the profile tab, or look in the menu at the top right for "Switch profiles" / "Alternar perfis"), choose that account and check the profile again. If the account is not available, stop with status "failed".

3. Check the post is not out yet. On the profile, under the "Threads" tab, read the newest one or two posts (snapshot; screenshot and zoom when the text does not show). If one starts with the post's first line, stop with status "already_posted".

4. If the post has images or videos, put them in the gallery now: push_media with paths (the absolute paths on the PC, in posting order) and clear=true. They land in the album "{{album}}", the last one newest.

5. Open the composer with the exact text: share_text with activity={{share_activity}} and the whole post as text. Snapshot: the composer must show the text under the right username.

6. If you pushed media, attach it: tap the gallery button in the composer (a picture icon under the text). If the picker shows albums, open "{{album}}"; otherwise the newest items are the files you pushed, the last pushed first. Before selecting, take a screenshot and zoom: the count and the kind (photo or video) must match the post's files. Select them in posting order and confirm. If anything here goes wrong, back out without attaching anything and stop with status "failed".

7. Check before the final button. The text must start with the post's first line and end with its last line (snapshot, or screenshot and zoom). The attached media must be exactly the post's files. If the app says the text is too long, stop with status "failed" and say so. If anything differs, discard the draft and stop with status "failed".

8. The final button is "Post" / "Publicar". {{final_step}}

9. Confirm. Wait up to 30 seconds for the upload to finish ("Posting" / "Publicando" goes away). Open the profile's "Threads" tab and find the new post at the top, starting with the post's first line. Then do the cleanup from the rules and stop with status "posted", or "failed" if it is not there after a minute, saying what you saw.

To discard a draft: press back or tap "Cancel" / "Cancelar" in the composer, then "Discard" / "Descartar", never "Save draft" / "Salvar rascunho".

## Rules

{{common_rules}}
- Leave who can reply, the topic and the sharing toggles (Instagram, the fediverse) as the app has them.

## Final status

Finish with exactly one of these:
- "posted": you published it and saw it at the top of the profile.
- "already_posted": it was already out in step 3, so you published nothing.
- "rehearsed": a rehearsal; the draft is discarded and nothing was published.
- "failed": something went wrong or did not match; say what you saw. Nothing was published, or you could not confirm it.
- "blocked": the phone could not be used (missing, unauthorized, locked or busy) or the app is not installed.
