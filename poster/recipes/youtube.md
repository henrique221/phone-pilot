<!--
YouTube guide for borges-android (the post_guide tool and the scheduled poster): one video uploaded as a Short
from the YouTube app.

UNTESTED: written from the YouTube Android app's usual layout and the borges-android tools; it has never posted
from a phone. YouTube has no share screen that takes text, so the upload goes through the app's create button,
and the title is typed: printable ASCII only. The post's first line is the title (at most 100 characters); the
other lines, if any, go in the description. The scheduled poster refuses posts that break these rules before it
starts.

Check first, with a rehearsal: what the create button ("+") offers ("Create a Short", "Upload a video"); how the
gallery picks a video from the album; the trim and edit screens; where the title and the description go on the
details screen; whether the app asks if the video is made for kids; the upload button; how a discarded upload is
confirmed. Then fix the steps below and remove this note's UNTESTED line from your copy.
-->
# Upload a video to {{network}} from the phone

Phone: {{phone}}. App: {{package}}. Account: {{account}}.

{{author_rule}}

{{caption_rule}}

The post's first line is the video's title, at most 100 characters. The other lines, if there are any, are the description.

Labels are quoted in English, then in Portuguese after a slash; the app may show either.

## Steps

1. Call status. Stop with status "blocked" if the phone is missing or unauthorized, or sits on the lock screen.

2. Check the channel. Open package={{package}} with fresh=true and wait for the home screen. Tap "You" / "Você" at the bottom right: the channel's name shows at the top. If it is not the account the author rule asks for, tap the name or "Switch account" / "Alternar conta", choose that channel and check again. If it is not listed, stop with status "failed".

3. Check the video is not out yet. Under "You" / "Você", open "Your videos" / "Seus vídeos" (or the channel's Shorts tab) and read the newest titles (snapshot; screenshot and zoom when the text does not show). If one is the post's first line, stop with status "already_posted". Press back to the home screen.

4. Put the video in the gallery: push_media with paths (the absolute path on the PC) and clear=true. It lands in the album "{{album}}". A post without exactly one video cannot go out here: stop with status "failed".

5. Start the upload: tap the create button ("+") at the bottom and choose "Create a Short" / "Criar um Short". If the app asks for the camera or the microphone, deny it. Tap the gallery button (the picture at the bottom left of the camera).

6. Pick the video. If the gallery has an album menu, choose "{{album}}"; otherwise the newest item is the video you pushed. Take a screenshot and zoom before selecting: it must be a video, with the length you expect. Select it and tap "Next" / "Avançar" or "Done" / "Concluído" through the trim and edit screens without adding sound, text or effects.

7. Fill in the details. Type the post's first line into the title or caption field ("Caption your Short" / "Adicione uma legenda", or "Title" / "Título"), using ref to tap the field first. If the post has more lines and the screen has a description field ("Add description" / "Adicionar descrição", maybe under "Show more" / "Mostrar mais"), type the other lines there; if it has none, stop with status "failed" and say so. Read both back (snapshot, or screenshot and zoom). Leave the visibility as the app has it. If the app asks whether the video is made for kids and nothing is selected, stop with status "failed": that answer is the channel owner's to set in YouTube Studio.

8. Check before the final button. The channel is the right one (step 2), the video is the one you pushed, the title is the post's first line and the description holds the rest, exactly. If anything differs, discard the upload and stop with status "failed".

9. The final button is "Upload Short" / "Enviar Short" (or "Upload" / "Enviar"). {{final_step}}

10. Confirm. Wait for the upload to start, then open "You" / "Você", "Your videos" / "Seus vídeos": the new video must be at the top with the post's first line as its title; "Processing" / "Processando" is fine. Then do the cleanup from the rules and stop with status "posted", or "failed" if it is not there after 3 minutes, saying what you saw.

To discard: press back through the screens; when the app asks, choose "Discard" / "Descartar", never "Save draft" / "Salvar rascunho".

## Rules

{{common_rules}}

## Final status

Finish with exactly one of these:
- "posted": you uploaded it and saw it at the top of your videos with the right title.
- "already_posted": it was already out in step 3, so you uploaded nothing.
- "rehearsed": a rehearsal; the upload is discarded and nothing was published.
- "failed": something went wrong or did not match; say what you saw. Nothing was published, or you could not confirm it.
- "blocked": the phone could not be used (missing, unauthorized, locked or busy) or the app is not installed.
