<!--
LinkedIn guide for borges-android (the post_guide tool and the scheduled poster).

Tested on a real phone, LinkedIn Android app in Portuguese on Android 16, December 2026: posting as a company
page that the signed-in member manages, with text only and with text plus one image. The flow below is that one
with the page's name taken from {{account}}.

Not tested: posting as the personal profile, more than one image, a video, the English app (the resource ids
were the same in both languages in every screen checked), and the duplicate check through the search bar or the
profile: the tested runs opened the page's admin list of posts by its address. If you know that address, put it
in step 2 instead of the search, for example:
  open url=https://www.linkedin.com/company/<page id>/admin/page-posts/published/ package={{package}}
then tap the menu chip (id pages_central_nav_bar_drop_down_chip) and choose "Page posts".

Placeholders between double braces are filled by poster/lib/recipes.mjs. Comments like this one never reach
the agent.
-->
# Post on {{network}} from the phone

Phone: {{phone}}. App: {{package}}. Account: {{account}}.

{{author_rule}}

{{caption_rule}}

The app may show English or Portuguese; the resource ids below are the same in both. Labels are quoted in English, then in Portuguese after a slash.

## Steps

1. Call status. Stop with status "blocked" if the phone is missing or unauthorized, or sits on the lock screen.

2. Check the post is not out yet. Open package={{package}} with fresh=true and find the newest posts of {{account}}:
   - the member's own profile: tap the profile photo at the top left, then "View profile" / "Ver perfil", scroll down to "Activity" / "Atividade" and open "Show all posts" / "Exibir todas as publicações";
   - a page: tap the search bar, type the page's name (type with ascii_fallback=true is fine here: it is a search, not the post), open the page whose name matches exactly and its "Posts" / "Publicações" tab. If the app opens the page's admin view, tap the menu chip (id pages_central_nav_bar_drop_down_chip) and choose "Page posts" / "Publicações na página".
   Post text is not in the accessibility tree: read the newest one or two posts on a screenshot, and zoom when the text is small. If one starts with the post's first line, stop with status "already_posted". If you cannot find the list, go on and say so in the detail.

3. If the post has images or videos, put them in the gallery now: push_media with paths (the absolute paths on the PC, in posting order) and clear=true. They land in the album "{{album}}", the last one newest.

4. Open the composer with the exact text, starting from the home feed: open package={{package}} with fresh=true and wait a few seconds for the feed (wait_for with seconds=5). Then share_text with activity={{share_activity}} and the whole post as text. A composer opened right after a page's admin view is tied to an author it never names, so it cannot be checked: always start from the feed.

5. Remove the link preview. When the text has a link, LinkedIn attaches a preview card under it, up to 10 seconds after share_text: wait for its remove button (wait_for with text "share_compose_preview_clear_button" and seconds=10; if no card comes, the wait just ends with an error and you go on), then tap it (id share_compose_preview_clear_button, "Remove preview" / "Remover pré-visualização do compartilhamento"). While it is attached, LinkedIn disables every author but the signed-in member ("Remove the attachment to post from another account") and media cannot be added. The link stays in the text.

6. Choose the author. Tap the post settings button at the top (id share_compose_actor_visibility, "Post settings" / "Configurações de publicação"). The sheet's first row names the author (id unified_settings_actor_switcher_container, "Post by <name>" / "Publicação de <name>"). If it already names the right author, keep it. Otherwise tap the row, select the author by its name (id actor_switcher_element_container) and tap "Done" / "Concluído" (id unified_settings_actor_switcher_sheet_done_button); the row must then read "Post by <author>". If the author shows disabled, the preview card is still attached: go back, remove it as in step 5 and try again. If the author you need is not in the list at all, stop with status "failed". Leave who can see the post as it is (a page posts to "Anyone" / "Todos"). Press back to close the sheet. If the sheet has no author row, close the composer (id share_compose_close_button), choose "Discard" / "Descartar" and do step 4 again, once; if the row is still missing, stop with status "failed".

7. If you pushed media in step 3, attach it now, after the author switch: an attachment added before the switch keeps the post on the member's own profile. Tap "Media" / "Mídia" (id detour_item; "Event" / "Evento" has the same id, so go by the text). In the photo picker, snapshot again before tapping: a cloud backup banner can push the grid down, and its buttons must never be tapped. If the picker shows albums, open "{{album}}": it holds only this post's files. Otherwise the newest items at the top of the grid are the files you pushed, the last pushed first. Before selecting, take a screenshot and zoom on them: the count and the kind (photo or video; a video shows its length) must match the post's files. Select them in posting order, then tap "Done" / "Concluir". LinkedIn's media editor opens: take a screenshot to check it shows the right media, then tap "Next" / "Avançar" (id media_editor_next_button). If anything here goes wrong, back out without attaching anything and stop with status "failed".

8. Check before the final button. Open the post settings again, confirm the author row names the right author, then press back. The text field (id share_compose_text_input_entities) must start with the post's first line and end with its last line: read it on a snapshot, or on a screenshot (zoom) when the snapshot shows only the field's placeholder, as it does for long posts. On a screenshot, the composer shows the author's picture: a page has a square logo, a member a round photo. The attached media must be exactly the post's files, or nothing for a text post. If anything differs, close the composer (id share_compose_close_button), choose "Discard" / "Descartar" and stop with status "failed".

9. The final button is "Post" / "Publicar" (id share_compose_post_button). {{final_step}}

10. Confirm. Wait up to 30 seconds for the composer to close or for a confirmation. A Premium or trial sheet may show up: close it with its X (id close_icon_image_view); its "No" / "Não" button may do nothing. Open the posts list again as in step 2 and find the new post at the top, starting with the post's first line. Then do the cleanup from the rules and stop with status "posted", or "failed" if it is not there after a minute, saying what you saw.

## Rules

{{common_rules}}
- Discarding a draft can drop you on whatever app sat behind the share screen: press home anyway.
- After any scroll in the composer, read the text again before the final button.

## Final status

Finish with exactly one of these:
- "posted": you published it and saw it at the top of the posts list.
- "already_posted": it was already out in step 2, so you published nothing.
- "rehearsed": a rehearsal; the draft is discarded and nothing was published.
- "failed": something went wrong or did not match; say what you saw. Nothing was published, or you could not confirm it.
- "blocked": the phone could not be used (missing, unauthorized, locked or busy) or the app is not installed.
