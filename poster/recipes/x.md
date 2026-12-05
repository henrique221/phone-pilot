<!--
X (Twitter) guide for borges-android (the post_guide tool and the scheduled poster).

UNTESTED: written from the X Android app's usual layout and the borges-android tools; it has never posted
from a phone. The only thing checked is that the app lists com.twitter.android/com.twitter.composer.ComposerActivity
among its text share screens (XChatShareActivity, the other one, sends a direct message).

Check first, with a rehearsal: that share_text opens the composer with the whole text and the account you
expect; where the account switcher sits (the side menu, from the profile photo at the top left); the label or
id of the photo button in the composer and how the media picker shows the album; the label and id of the post
button. Then fix the steps below and remove this note's UNTESTED line from your copy.
-->
# Post on {{network}} from the phone

Phone: {{phone}}. App: {{package}}. Account: {{account}}.

{{author_rule}}

{{caption_rule}}

Labels are quoted in English, then in Portuguese after a slash; the app may show either.

## Steps

1. Call status. Stop with status "blocked" if the phone is missing or unauthorized, or sits on the lock screen.

2. Check the account. Open package={{package}} with fresh=true and wait for the home timeline. Tap the profile photo at the top left: the side menu shows the signed-in account's name and @handle. If it is not the account the author rule asks for, tap the accounts button in the menu, choose that account and open the menu again to check it. If the account is not listed, stop with status "failed".

3. Check the post is not out yet. In the side menu, tap "Profile" / "Perfil", then the "Posts" tab. Read the newest one or two posts (snapshot; screenshot and zoom when the text does not show). If one starts with the post's first line, stop with status "already_posted". Then press back until the home timeline shows.

4. If the post has images or videos, put them in the gallery now: push_media with paths (the absolute paths on the PC, in posting order) and clear=true. They land in the album "{{album}}", the last one newest. X takes up to 4 images or 1 video.

5. Open the composer with the exact text: share_text with activity={{share_activity}} and the whole post as text. Snapshot: the composer must show the text and the account's photo next to it.

6. If you pushed media, attach it: tap the photo button in the composer's toolbar ("Add photos or video" / "Adicionar fotos ou vídeo"), not the strip of recent photos above it. If the picker shows albums, open "{{album}}"; otherwise the newest items are the files you pushed, the last pushed first. Before selecting, take a screenshot and zoom: the count and the kind (photo or video) must match the post's files. Select them in posting order and confirm ("Add" / "Adicionar" or "Done" / "Concluído"). If anything here goes wrong, back out without attaching anything and stop with status "failed".

7. Check before the final button. The text must start with the post's first line and end with its last line (snapshot, or screenshot and zoom). The attached media must be exactly the post's files. A red or negative character counter means the text is longer than this account may post: stop with status "failed" and say so. If anything differs, discard the draft and stop with status "failed".

8. The final button is "Post" / "Postar" at the top right of the composer. {{final_step}}

9. Confirm. Wait up to 30 seconds for the composer to close. Open the profile's "Posts" tab as in step 3 and find the new post at the top, starting with the post's first line. Then do the cleanup from the rules and stop with status "posted", or "failed" if it is not there after a minute, saying what you saw.

To discard a draft: tap the composer's close button (X or "Cancel" / "Cancelar"), then "Delete" / "Excluir" (or "Discard" / "Descartar"), never "Save" / "Salvar".

## Rules

{{common_rules}}
- Leave the reply settings ("Everyone can reply" / "Qualquer pessoa pode responder") and every other composer option as the app has them.

## Final status

Finish with exactly one of these:
- "posted": you published it and saw it at the top of the profile's posts.
- "already_posted": it was already out in step 3, so you published nothing.
- "rehearsed": a rehearsal; the draft is discarded and nothing was published.
- "failed": something went wrong or did not match; say what you saw. Nothing was published, or you could not confirm it.
- "blocked": the phone could not be used (missing, unauthorized, locked or busy) or the app is not installed.
