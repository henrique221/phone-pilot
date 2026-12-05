<!--
Facebook guide for borges-android (the post_guide tool and the scheduled poster).

UNTESTED: written from the Facebook Android app's usual layout and the borges-android tools; it has never posted
from a phone. The only thing checked is that the app lists
com.facebook.katana/com.facebook.composer.shareintent.ImplicitShareIntentHandlerDefaultAlias among its text share
screens.

Check first, with a rehearsal: what share_text opens (a full "Create post" composer or a short share sheet with
"Share now"); which profile it posts as and how to switch to a page (the profile switcher in the menu); whether it
offers Feed and Story and which one is selected; how to attach photos from the album; the label of the final
button; how a discarded draft is confirmed. Then fix the steps below and remove this note's UNTESTED line from
your copy.
-->
# Post on {{network}} from the phone

Phone: {{phone}}. App: {{package}}. Account: {{account}}.

{{author_rule}}

{{caption_rule}}

Labels are quoted in English, then in Portuguese after a slash; the app may show either.

## Steps

1. Call status. Stop with status "blocked" if the phone is missing or unauthorized, or sits on the lock screen.

2. Check the profile. Open package={{package}} with fresh=true and wait for the feed. Open the menu (the "Menu" tab, or your photo): the top shows the profile in use. If it is not the one the author rule asks for, use the profile switcher there ("Switch profile" / "Alternar perfil", a down arrow by the name) to choose it, wait for the app to reload, and check the menu again. If it is not available, stop with status "failed".

3. Check the post is not out yet. From the menu, open the profile in use and scroll to its posts. Read the newest one or two (snapshot; screenshot and zoom when the text does not show). If one starts with the post's first line, stop with status "already_posted". Then press back to the feed.

4. If the post has images or videos, put them in the gallery now: push_media with paths (the absolute paths on the PC, in posting order) and clear=true. They land in the album "{{album}}", the last one newest.

5. Open the composer with the exact text: share_text with activity={{share_activity}} and the whole post as text. Snapshot: it must show the text and the right profile's name as the author. If it is a short share sheet with "Share now" / "Compartilhar agora" and you have media to attach, look for a button that opens the full editor ("Edit" / "Editar" or "Create post" / "Criar publicação"); if there is none, stop with status "failed" and say so. Where it asks where to share, keep the feed only: leave Story and groups unselected.

6. If you pushed media, attach it: tap "Photo/video" / "Foto/vídeo". If the picker shows albums, open "{{album}}"; otherwise the newest items are the files you pushed, the last pushed first. Before selecting, take a screenshot and zoom: the count and the kind (photo or video) must match the post's files. Select them in posting order and tap "Done" / "Concluir" or "Next" / "Avançar". If anything here goes wrong, back out without attaching anything and stop with status "failed".

7. Check before the final button. The author is the right profile; the text starts with the post's first line and ends with its last line (snapshot, or screenshot and zoom); the attached media is exactly the post's files; only the feed is selected. If anything differs, discard the draft and stop with status "failed".

8. The final button is "Post" / "Publicar" (or "Share now" / "Compartilhar agora" on the short share sheet). {{final_step}}

9. Confirm. Wait up to 60 seconds for the upload to finish. Open the profile's posts as in step 3 and find the new post at the top, starting with the post's first line. Then do the cleanup from the rules and stop with status "posted", or "failed" if it is not there after a minute, saying what you saw.

To discard a draft: press back or tap the composer's close button, then "Discard post" / "Descartar publicação", never "Save as draft" / "Salvar como rascunho".

## Rules

{{common_rules}}
- Leave the audience ("Public", "Friends") and every other option as the app has them. Never boost the post.

## Final status

Finish with exactly one of these:
- "posted": you published it and saw it at the top of the profile's posts.
- "already_posted": it was already out in step 3, so you published nothing.
- "rehearsed": a rehearsal; the draft is discarded and nothing was published.
- "failed": something went wrong or did not match; say what you saw. Nothing was published, or you could not confirm it.
- "blocked": the phone could not be used (missing, unauthorized, locked or busy) or the app is not installed.
