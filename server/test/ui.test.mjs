import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decodeEntities, matches, parseBounds, parseDump, render, selectNodes } from '../lib/ui.mjs';

const XML = `<?xml version='1.0' encoding='UTF-8' standalone='yes' ?><hierarchy rotation="0">
<node index="0" text="" resource-id="" class="android.widget.FrameLayout" package="com.linkedin.android" content-desc="" checkable="false" checked="false" clickable="false" enabled="true" focusable="false" focused="false" scrollable="false" long-clickable="false" password="false" selected="false" bounds="[0,0][1080,2316]">
  <node index="0" text="" resource-id="com.linkedin.android:id/share_compose_post_button" class="android.widget.Button" package="com.linkedin.android" content-desc="" checkable="false" checked="false" clickable="true" enabled="false" focusable="true" focused="false" scrollable="false" long-clickable="false" password="false" selected="false" bounds="[880,120][1060,220]">
    <node index="0" text="Post" resource-id="" class="android.widget.TextView" package="com.linkedin.android" content-desc="" checkable="false" checked="false" clickable="false" enabled="true" focusable="false" focused="false" scrollable="false" long-clickable="false" password="false" selected="false" bounds="[900,140][1040,200]" />
  </node>
  <node index="1" text="Tom &amp; Jerry&#10;line two" resource-id="com.linkedin.android:id/share_compose_text_input" class="android.widget.EditText" package="com.linkedin.android" content-desc="" checkable="false" checked="false" clickable="true" enabled="true" focusable="true" focused="true" scrollable="false" long-clickable="true" password="false" selected="false" bounds="[0,300][1080,900]" />
  <node index="2" text="" resource-id="" class="android.view.View" package="com.linkedin.android" content-desc="" checkable="false" checked="false" clickable="false" enabled="true" focusable="false" focused="false" scrollable="false" long-clickable="false" password="false" selected="false" bounds="[0,900][1080,1000]" />
  <node index="3" text="Offscreen" resource-id="" class="android.widget.TextView" package="com.linkedin.android" content-desc="" checkable="false" checked="false" clickable="false" enabled="true" focusable="false" focused="false" scrollable="false" long-clickable="false" password="false" selected="false" bounds="[0,2400][1080,2500]" />
  <node index="4" text="" resource-id="" class="android.widget.ImageButton" package="com.linkedin.android" content-desc="Close" checkable="false" checked="false" clickable="true" enabled="true" focusable="true" focused="false" scrollable="false" long-clickable="false" password="false" selected="false" bounds="[0,120][120,220]" />
  <node index="5" text="Zero" resource-id="" class="android.widget.TextView" package="com.linkedin.android" content-desc="" checkable="false" checked="false" clickable="false" enabled="true" focusable="false" focused="false" scrollable="false" long-clickable="false" password="false" selected="false" bounds="[10,10][10,50]" />
</node>
</hierarchy>`;

test('entities and bounds', () => {
  assert.equal(decodeEntities('a &amp; b &lt;c&gt; &quot;d&quot; &#10;&#x41;'), 'a & b <c> "d" \nA');
  assert.deepEqual(parseBounds('[880,120][1060,220]'), { x1: 880, y1: 120, x2: 1060, y2: 220 });
  assert.equal(parseBounds(''), null);
});

test('parses the tree with parents and children', () => {
  const nodes = parseDump(XML);
  assert.equal(nodes.length, 8);
  assert.equal(nodes[2].parent, 1);
  assert.deepEqual(nodes[1].children, [2]);
  assert.equal(nodes[3].text, 'Tom & Jerry\nline two');
  assert.equal(nodes[1].enabled, false);
});

test('lists actionable and text items, skipping empty, offscreen, zero-size and repeated labels', () => {
  const nodes = parseDump(XML);
  const listed = selectNodes(nodes, { screen: { w: 1080, h: 2316 } });
  const lines = render(nodes, listed);
  assert.deepEqual(lines, [
    '[1] Button "Post" id=share_compose_post_button (tap, disabled) @970,170',
    '[2] EditText "Tom & Jerry ⏎ line two" id=share_compose_text_input (tap, edit, focused) @540,600',
    '[3] ImageButton "Close" (tap) @60,170',
  ]);
});

test('interactive_only and matching', () => {
  const nodes = parseDump(XML);
  const listed = selectNodes(nodes, { interactiveOnly: true, screen: { w: 1080, h: 2316 } });
  assert.equal(listed.length, 3);
  assert.ok(matches(nodes, listed[0], 'post'));
  assert.ok(matches(nodes, listed[2], 'close'));
  assert.ok(!matches(nodes, listed[2], 'jerry'));
});
