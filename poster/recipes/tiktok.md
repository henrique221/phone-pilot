<!--
TikTok guide for borges-android (the post_guide tool and the scheduled poster).

UNTESTED: written from the TikTok Android app's usual layout and the borges-android tools; it has never posted
from a phone. TikTok has no share screen that takes text, so the post goes through the app's own create button,
and the description is typed: printable ASCII only. The scheduled poster refuses descriptions with other
characters before it starts.

Check first, with a rehearsal: what the create button ("+") opens and whether it asks for the camera; where
"Upload" sits and how its gallery shows the album; how photos (photo mode) differ from a video; the description
field, what the hashtag suggestions do while typing, and the "Post" button; how a discarded post is confirmed.
Then fix the steps below and remove this note's UNTESTED line from your copy.
-->
# Post on {{network}} from the phone

Phone: {{phone}}. App: {{package}}. Account: {{account}}.

{{author_rule}}

{{caption_rule}}

Labels are quoted in English, then in Portuguese after a slash; the app may show either.

## Steps

1. Call status. Stop with status "blocked" if the phone is missing or unauthorized, or sits on the lock screen.

2. Check the account. Open package={{package}} with fresh=true and wait for the feed. Tap "Profile" / "Perfil" at the bottom right: the name and @username show at the top. If it is not the account the author rule asks for, tap the name at the top, choose that account and check the profile again. If the account is not listed, stop with status "failed".

3. Check the post is not out yet. On the profile, open the newest video or photo post and read the start of its description (snapshot; screenshot and zoom when the text does not show). If it starts with the post's first line, stop with status "already_posted". Press back to the profile.

4. Put the post's video or photos in the gallery: push_media with paths (the absolute paths on the PC, in posting order) and clear=true. They land in the album "{{album}}", the last one newest. A post without media cannot go out on TikTok: stop with status "failed".

5. Start the post: tap the create button ("+") at the bottom. If the app asks for the camera or the microphone, deny it. Tap "Upload" / "Carregar" (the gallery picture next to the record button).

6. Pick the media. If the gallery has an album menu, choose "{{album}}"; otherwise the newest items are the files you pushed, the last pushed first. Before selecting, take a screenshot and zoom: the count and the kind (photo or video) must match the post's files. Select them in posting order and tap "Next" / "Avançar". On the edit screen, add no sound, effect or text: tap "Next" / "Avançar" again.

7. Write the description: type into the description field ("Add description..." / "Adicionar descrição...") with the whole post as text, using ref to tap the field first. Typing "#" or "@" opens a list of suggestions: never tap one; when you finish, close the list with press_key key=back once and snapshot to check you are still on the post screen. Read the description back (snapshot, or screenshot and zoom): it must be the post exactly. Leave who can watch, comments, the AI-generated content setting and the other options as the app has them.

8. Check before the final button. The account is the right one (step 2), the media are exactly the post's files, and the description is exact. If anything differs, discard the post and stop with status "failed".

9. The final button is "Post" / "Publicar" (never "Drafts" / "Rascunhos"). {{final_step}}

10. Confirm. Wait up to 2 minutes for the upload to finish. Open the profile: the newest post must have a description starting with the post's first line. Then do the cleanup from the rules and stop with status "posted", or "failed" if it is not there after 3 minutes, saying what you saw.

To discard: press back through the screens; when the app asks, choose "Discard" / "Descartar", never "Save draft" / "Salvar rascunho".

## Rules

{{common_rules}}

## Final status

Finish with exactly one of these:
- "posted": you published it and saw it first on the profile with the right description.
- "already_posted": it was already out in step 3, so you published nothing.
- "rehearsed": a rehearsal; the post is discarded and nothing was published.
- "failed": something went wrong or did not match; say what you saw. Nothing was published, or you could not confirm it.
- "blocked": the phone could not be used (missing, unauthorized, locked or busy) or the app is not installed.
