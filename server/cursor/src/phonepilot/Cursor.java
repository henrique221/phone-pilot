package phonepilot;

import android.content.res.Resources;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.PixelFormat;
import android.graphics.PorterDuff;
import android.graphics.RectF;
import android.graphics.Typeface;
import android.graphics.fonts.Font;
import android.graphics.fonts.FontFamily;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.SystemClock;
import android.util.DisplayMetrics;
import android.view.Surface;
import android.view.SurfaceControl;

import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.File;
import java.io.InputStreamReader;
import java.lang.reflect.Constructor;
import java.lang.reflect.Method;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;

/**
 * The agent's cursor on the phone: a purple arrow with a short word beside it, drawn above every app.
 * Started from the PC as `adb shell CLASSPATH=<jar> app_process / phonepilot.Cursor`, the way scrcpy starts its
 * server, so it runs as the shell user. Android 16 refuses a window from a process the activity manager did not
 * start, so the cursor is SurfaceFlinger layers instead: they have no input window, so touches reach the app under
 * them, and they are gone as soon as this process ends. Commands come in as JSON lines on stdin, answers go out
 * on stdout. Skip-screenshot is not used: on Android 13 and 16 it also hides the layers from scrcpy, so the PC
 * hides the cursor itself before a screenshot.
 */
public final class Cursor {
    static final String VERSION = "3";

    public static void main(String[] args) {
        Thread.setDefaultUncaughtExceptionHandler(new Thread.UncaughtExceptionHandler() {
            @Override
            public void uncaughtException(Thread t, Throwable e) {
                fail(e);
            }
        });
        try {
            String anchor = "auto";
            for (String a : args) {
                if (a.startsWith("anchor=")) anchor = a.substring(7);
            }
            Looper.prepareMainLooper();
            Screen screen = Screen.read(0);
            Overlay overlay = new Overlay(screen, anchor);
            send("{\"ready\":true,\"v\":\"" + VERSION + "\",\"density\":" + overlay.d
                    + ",\"w\":" + screen.width + ",\"h\":" + screen.height
                    + ",\"font\":" + (overlay.font != null)
                    + ",\"trusted\":" + overlay.trusted
                    + ",\"anchor\":" + JSONObject.quote(Anchor.name)
                    + (Anchor.why.isEmpty() ? "" : ",\"anchorWhy\":" + JSONObject.quote(Anchor.why))
                    + (fontWhy.isEmpty() ? "" : ",\"fontWhy\":" + JSONObject.quote(fontWhy)) + "}");
            readCommands(new Handler(Looper.getMainLooper()), overlay);
            Looper.loop();
        } catch (Throwable e) {
            fail(e);
        }
    }

    static String fontWhy = "";

    // app_process skips the zygote's font preload, so Typeface.DEFAULT is null in this process, and every public
    // way to make a Typeface needs it as the fallback. The label gets Roboto alone, built with no fallback: enough
    // for short Portuguese words. Without a font there is no word beside the arrow, rather than a native crash.
    static Typeface labelFont() {
        if (Typeface.DEFAULT != null) return Typeface.create(Typeface.DEFAULT, 600, false);
        try {
            Font font = new Font.Builder(new File("/system/fonts/Roboto-Regular.ttf"))
                    .setWeight(600)
                    .setFontVariationSettings("'wght' 600")
                    .build();
            FontFamily family = new FontFamily.Builder(font).build();
            long familyPtr = (long) FontFamily.class.getMethod("getNativePtr").invoke(family);
            Method create = Typeface.class.getDeclaredMethod(
                    "nativeCreateFromArray", long[].class, long.class, int.class, int.class);
            create.setAccessible(true);
            long ni = (long) create.invoke(null, new long[] {familyPtr}, 0L, 600, 0);
            Constructor<Typeface> ctor = Typeface.class.getDeclaredConstructor(long.class);
            ctor.setAccessible(true);
            return ctor.newInstance(ni);
        } catch (Throwable e) {
            fontWhy = rootOf(e);
            return null;
        }
    }

    static String rootOf(Throwable e) {
        Throwable root = e;
        while (root.getCause() != null && root.getCause() != root) root = root.getCause();
        StackTraceElement[] st = root.getStackTrace();
        return root.getClass().getSimpleName() + ": " + root.getMessage() + (st.length > 0 ? " at " + st[0] : "");
    }

    // A hidden method, by name and argument count: false when this Android lacks it.
    static boolean call(Object target, String name, Object... args) {
        for (Method m : target.getClass().getMethods()) {
            if (!m.getName().equals(name) || m.getParameterTypes().length != args.length) continue;
            try {
                m.invoke(target, args);
                return true;
            } catch (Throwable ignored) {
                // another overload may take these arguments
            }
        }
        return false;
    }

    static void readCommands(final Handler main, final Overlay overlay) {
        Thread reader = new Thread(new Runnable() {
            @Override
            public void run() {
                try {
                    BufferedReader in = new BufferedReader(new InputStreamReader(System.in, StandardCharsets.UTF_8));
                    for (String line = in.readLine(); line != null; line = in.readLine()) {
                        final String cmd = line.trim();
                        if (cmd.isEmpty()) continue;
                        main.post(new Runnable() {
                            @Override
                            public void run() {
                                overlay.command(cmd);
                            }
                        });
                    }
                } catch (Throwable e) {
                    send("{\"warn\":" + JSONObject.quote(String.valueOf(e)) + "}");
                }
                // The PC closed the pipe: the agent is done, and the layers go with this process.
                quit(0);
            }
        }, "phone-pilot-cursor-stdin");
        reader.setDaemon(true);
        reader.start();
    }

    static void send(String json) {
        synchronized (System.out) {
            System.out.print(json + "\n");
            System.out.flush();
        }
    }

    static void reply(String id) {
        if (id != null) send("{\"id\":" + JSONObject.quote(id) + "}");
    }

    static void fail(Throwable e) {
        Throwable root = e;
        while (root.getCause() != null && root.getCause() != root) root = root.getCause();
        send("{\"error\":" + JSONObject.quote(root.getClass().getSimpleName() + ": " + root.getMessage()) + "}");
        quit(2);
    }

    static void quit(int code) {
        try {
            Anchor.detach();
        } finally {
            System.exit(code);
        }
    }
}

/**
 * Android 14+ scrcpy mirrors only the window manager's tree, and Android 16 refuses a window to this process. What
 * it does take from the shell (INTERNAL_SYSTEM_WINDOW) is a layer to hang in the system's accessibility overlay,
 * which is in that tree. A layer hung there outlives this process, so it is only a mirror of our root layer: if
 * this process dies without cleaning up, the root dies with it and the mirror is left empty.
 */
final class Anchor {
    static final int UNSHOWN_STACK = 0x7B0E5E00; // no display shows this layer stack
    static String name = "none";
    static String why = "";
    private static SurfaceControl mirror;

    static boolean attach(SurfaceControl root, int displayId) {
        try {
            IBinder b = (IBinder) Class.forName("android.os.ServiceManager")
                    .getMethod("getService", String.class).invoke(null, "accessibility");
            Object am = Class.forName("android.view.accessibility.IAccessibilityManager$Stub")
                    .getMethod("asInterface", IBinder.class).invoke(null, b);
            Method attach = am.getClass().getMethod(
                    "attachAccessibilityOverlayToDisplay", int.class, SurfaceControl.class);
            SurfaceControl m = (SurfaceControl) SurfaceControl.class
                    .getMethod("mirrorSurface", SurfaceControl.class).invoke(null, root);
            attach.invoke(am, displayId, m);
            mirror = m;
            name = "a11y";
            return true;
        } catch (Throwable e) {
            why = Cursor.rootOf(e);
            return false;
        }
    }

    static synchronized void detach() {
        if (mirror == null) return;
        SurfaceControl.Transaction t = new SurfaceControl.Transaction();
        t.reparent(mirror, null);
        if (!Cursor.call(t, "apply", true)) t.apply();
        mirror = null;
    }
}

/** Size, density and layer stack of a display, read the way scrcpy reads them. */
final class Screen {
    int displayId, width, height, densityDpi, layerStack;

    static Screen read(int displayId) {
        Screen s = new Screen();
        s.displayId = displayId;
        try {
            IBinder b = (IBinder) Class.forName("android.os.ServiceManager")
                    .getMethod("getService", String.class).invoke(null, "display");
            Object dm = Class.forName("android.hardware.display.IDisplayManager$Stub")
                    .getMethod("asInterface", IBinder.class).invoke(null, b);
            Object info = dm.getClass().getMethod("getDisplayInfo", int.class).invoke(dm, displayId);
            Class<?> c = info.getClass();
            s.width = c.getField("logicalWidth").getInt(info);
            s.height = c.getField("logicalHeight").getInt(info);
            s.densityDpi = c.getField("logicalDensityDpi").getInt(info);
            s.layerStack = c.getField("layerStack").getInt(info);
        } catch (Throwable e) {
            DisplayMetrics m = Resources.getSystem().getDisplayMetrics();
            s.width = m.widthPixels;
            s.height = m.heightPixels;
            s.densityDpi = m.densityDpi;
            s.layerStack = 0;
        }
        return s;
    }
}

/**
 * Two small layers: the arrow with its word, moved by transactions (redrawn only when the word changes or moves to
 * the arrow's other side), and the ring of a click. Sizes are in dp, close to a desktop mouse pointer's.
 */
final class Overlay {
    static final int PURPLE = 0xFF7C3AED;
    static final int Z = Integer.MAX_VALUE - 16;
    static final long IDLE_MS = 30000;
    static final long FADE_MS = 160;
    static final long RING_MS = 550;
    static final long DOTS_MS = 400;
    static final long FRAME_MS = 16;
    static final String THINKING = "pensando";
    static final String[] DOTS = {"", ".", "..", "..."};
    static final float PAD = 6; // above the tip, room for the shadow
    static final float LEFT = 110; // left of the tip: room for a word that does not fit on its right
    static final float RIGHT = 144;
    static final float BOX_H = 50;
    static final float RING_R = 15;

    final float d;
    final Typeface font;
    final boolean trusted;
    private final int rs;
    private final int screenW;
    private final SurfaceControl root;
    private final SurfaceControl arrowLayer;
    private final SurfaceControl ringLayer;
    private final Surface arrowSurface;
    private final Surface ringSurface;
    private final SurfaceControl.Transaction tx = new SurfaceControl.Transaction();
    private final Paint fill = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint edge = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint tag = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint text = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint ring = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Path arrow = new Path();
    private final RectF box = new RectF();
    private final Handler handler = new Handler(Looper.getMainLooper());
    private final ArrayList<String> replies = new ArrayList<>();

    private boolean placed, visible, ringVisible, dirty, scheduled;
    private float x, y, fromX, fromY, toX, toY;
    private long glideStart, glideMs, lastTick;
    private String arriveId;
    private float alpha, alphaFrom, alphaTo;
    private long fadeStart;
    private long ringStart = -1;
    private String label = "";
    private float wordW; // the word's box width in dp, with room for the dots of THINKING
    private boolean wordLeft; // near the right edge the word goes to the left of the arrow
    private int dots;

    private final Runnable frame = new Runnable() {
        @Override
        public void run() {
            scheduled = false;
            tick();
        }
    };

    private final Runnable idle = new Runnable() {
        @Override
        public void run() {
            fadeTo(0f);
        }
    };

    private final Runnable dotsTick = new Runnable() {
        @Override
        public void run() {
            if (!THINKING.equals(label) || alphaTo <= 0f) return;
            dots = (dots + 1) % DOTS.length;
            dirty = true;
            kick();
            handler.postDelayed(this, DOTS_MS);
        }
    };

    Overlay(Screen screen, String anchorMode) {
        d = screen.densityDpi / 160f;
        screenW = screen.width;
        font = Cursor.labelFont();
        fill.setColor(PURPLE);
        fill.setShadowLayer(2, 0, 1, 0x73000000);
        edge.setColor(0xFFFFFFFF);
        edge.setStyle(Paint.Style.STROKE);
        edge.setStrokeWidth(1.5f);
        edge.setStrokeJoin(Paint.Join.ROUND);
        tag.setColor(PURPLE);
        tag.setShadowLayer(2, 0, 1, 0x4D000000);
        text.setColor(0xFFFFFFFF);
        text.setTextSize(10);
        if (font != null) text.setTypeface(font);
        ring.setColor(PURPLE);
        ring.setStyle(Paint.Style.STROKE);
        ring.setStrokeWidth(2 * d);
        // The usual mouse-pointer arrow, in a 22x30 box whose tip is at (2, 2).
        arrow.moveTo(2, 2);
        arrow.lineTo(2, 24);
        arrow.lineTo(7.6f, 18.6f);
        arrow.lineTo(11.4f, 27.4f);
        arrow.lineTo(15, 25.8f);
        arrow.lineTo(11.3f, 17.2f);
        arrow.lineTo(19, 17.2f);
        arrow.close();

        rs = Math.round(2 * (RING_R * 1.7f + 2) * d);
        SurfaceControl.Builder rootBuilder = new SurfaceControl.Builder().setName("PhonePilot");
        Cursor.call(rootBuilder, "setContainerLayer");
        root = rootBuilder.build();
        arrowLayer = layer("PhonePilotCursor", Math.round((LEFT + RIGHT) * d), Math.round(BOX_H * d), root);
        ringLayer = layer("PhonePilotClick", rs, rs, root);
        arrowSurface = new Surface(arrowLayer);
        ringSurface = new Surface(ringLayer);
        boolean allTrusted = true;
        for (SurfaceControl sc : new SurfaceControl[] {root, arrowLayer, ringLayer}) {
            // Without this, the input dispatcher may count the layer as an untrusted overlay and drop touches under it.
            allTrusted &= Cursor.call(tx, "setTrustedOverlay", sc, true);
        }
        trusted = allTrusted;
        tx.setLayer(ringLayer, 0);
        tx.setLayer(arrowLayer, 1);
        tx.setVisibility(ringLayer, false);
        tx.setVisibility(arrowLayer, false);
        tx.setVisibility(root, true);
        boolean anchored = !"none".equals(anchorMode) && Anchor.attach(root, screen.displayId);
        Cursor.call(tx, "setLayerStack", root, anchored ? Anchor.UNSHOWN_STACK : screen.layerStack);
        tx.setLayer(root, Z);
        tx.apply();
    }

    private static SurfaceControl layer(String name, int w, int h, SurfaceControl parent) {
        return new SurfaceControl.Builder()
                .setName(name)
                .setBufferSize(w, h)
                .setFormat(PixelFormat.TRANSLUCENT)
                .setParent(parent)
                .build();
    }

    void command(String json) {
        String id = null;
        try {
            JSONObject o = new JSONObject(json);
            id = o.has("id") ? o.getString("id") : null;
            String op = o.optString("op");
            if (!"hide".equals(op)) {
                handler.removeCallbacks(idle);
                handler.postDelayed(idle, IDLE_MS);
            }
            switch (op) {
                case "go":
                    if (o.has("label")) setLabel(o.getString("label"));
                    if (o.has("fx") && !placed) place((float) o.getDouble("fx"), (float) o.getDouble("fy"));
                    go((float) o.getDouble("x"), (float) o.getDouble("y"), o.optLong("ms", -1), id);
                    return;
                case "click":
                    click((float) o.getDouble("x"), (float) o.getDouble("y"));
                    break;
                case "label":
                    setLabel(o.optString("label"));
                    if (placed) show();
                    break;
                case "show":
                    if (placed) show();
                    break;
                case "hide":
                    hide(id);
                    return;
                case "fade":
                    fadeTo(0f);
                    break;
                case "sync":
                    break;
                case "bye":
                    Cursor.quit(0);
                    return;
                default:
                    Cursor.send("{\"warn\":" + JSONObject.quote("unknown op " + op) + "}");
            }
        } catch (Throwable e) {
            Cursor.send("{\"warn\":" + JSONObject.quote(String.valueOf(e)) + "}");
        }
        Cursor.reply(id);
    }

    private void place(float px, float py) {
        x = toX = px;
        y = toY = py;
        placed = true;
        dirty = true;
    }

    // With no position yet, the arrow comes in from a little below and to the right of the target. ms, when given,
    // is the glide's length: a swipe's, so the arrow moves with the finger.
    private void go(float gx, float gy, long ms, String id) {
        if (!placed) place(gx + 32 * d, gy + 48 * d);
        show();
        if (arriveId != null) replies.add(arriveId);
        fromX = x;
        fromY = y;
        toX = gx;
        toY = gy;
        float dp = (float) Math.hypot(gx - x, gy - y) / d;
        glideMs = dp < 1 ? 0 : ms >= 0 ? Math.min(ms, 5000) : (long) Math.max(120, Math.min(350, dp * 0.5f));
        if (glideMs == 0) {
            x = gx;
            y = gy;
            arriveId = null;
            replies.add(id);
        } else {
            glideStart = SystemClock.uptimeMillis();
            arriveId = id;
        }
        kick();
    }

    private void click(float cx, float cy) {
        if (placed) show();
        ringStart = SystemClock.uptimeMillis();
        tx.setPosition(ringLayer, cx - rs / 2f, cy - rs / 2f);
        if (!ringVisible) {
            tx.setVisibility(ringLayer, true);
            ringVisible = true;
        }
        kick();
    }

    private void setLabel(String word) {
        String next = word == null ? "" : word;
        if (next.equals(label)) return;
        label = next;
        wordW = label.isEmpty() || font == null ? 0 : text.measureText(THINKING.equals(label) ? label + "..." : label);
        dots = 0;
        handler.removeCallbacks(dotsTick);
        if (THINKING.equals(label)) handler.postDelayed(dotsTick, DOTS_MS);
        dirty = true;
        kick();
    }

    private void show() {
        if (!visible) {
            tx.setVisibility(arrowLayer, true);
            visible = true;
        }
        if (alphaTo < 1f || alpha < 1f) fadeTo(1f);
        if (THINKING.equals(label)) {
            handler.removeCallbacks(dotsTick);
            handler.postDelayed(dotsTick, DOTS_MS);
        }
        kick();
    }

    // Before a screenshot for the agent: nothing of the cursor on screen, then the answer.
    private void hide(final String id) {
        if (visible) {
            tx.setVisibility(arrowLayer, false);
            visible = false;
        }
        if (ringVisible) {
            tx.setVisibility(ringLayer, false);
            ringVisible = false;
            ringStart = -1;
        }
        if (!Cursor.call(tx, "apply", true)) tx.apply();
        handler.postDelayed(new Runnable() {
            @Override
            public void run() {
                Cursor.reply(id);
            }
        }, 2 * FRAME_MS);
    }

    private void fadeTo(float target) {
        alphaFrom = alpha;
        alphaTo = target;
        fadeStart = SystemClock.uptimeMillis();
        kick();
    }

    private void kick() {
        if (scheduled) return;
        scheduled = true;
        handler.postDelayed(frame, Math.max(0, lastTick + FRAME_MS - SystemClock.uptimeMillis()));
    }

    private void tick() {
        long now = SystemClock.uptimeMillis();
        lastTick = now;
        boolean more = false;
        if (glideMs > 0) {
            float t = Math.min(1f, (now - glideStart) / (float) glideMs);
            float k = 1f - (1f - t) * (1f - t) * (1f - t);
            x = fromX + (toX - fromX) * k;
            y = fromY + (toY - fromY) * k;
            if (t >= 1f) {
                glideMs = 0;
                replies.add(arriveId);
                arriveId = null;
            } else {
                more = true;
            }
        }
        if (placed) {
            boolean left = wordW > 0 && x + (29 + wordW) * d > screenW;
            if (left != wordLeft) {
                wordLeft = left;
                dirty = true;
            }
            tx.setPosition(arrowLayer, x - LEFT * d, y - PAD * d);
        }
        if (alpha != alphaTo) {
            float t = Math.min(1f, (now - fadeStart) / (float) FADE_MS);
            alpha = t >= 1f ? alphaTo : alphaFrom + (alphaTo - alphaFrom) * t;
            tx.setAlpha(arrowLayer, alpha);
            if (t < 1f) {
                more = true;
            } else if (alphaTo <= 0f && visible) {
                tx.setVisibility(arrowLayer, false);
                visible = false;
                handler.removeCallbacks(dotsTick);
            }
        }
        if (ringStart >= 0) {
            float t = Math.min(1f, (now - ringStart) / (float) RING_MS);
            if (t >= 1f) {
                ringStart = -1;
                tx.setVisibility(ringLayer, false);
                ringVisible = false;
            } else {
                drawRing(1f - (1f - t) * (1f - t));
                more = true;
            }
        }
        if (dirty && placed) {
            drawArrow();
            dirty = false;
        }
        tx.apply();
        for (String id : replies) Cursor.reply(id);
        replies.clear();
        if (more) kick();
    }

    private void drawArrow() {
        Canvas c = arrowSurface.lockCanvas(null);
        try {
            c.drawColor(0, PorterDuff.Mode.CLEAR);
            c.translate(LEFT * d, PAD * d);
            c.scale(d, d);
            c.translate(-2, -2);
            c.drawPath(arrow, fill);
            c.drawPath(arrow, edge);
            if (!label.isEmpty() && font != null) {
                if (wordLeft) box.set(-1 - wordW - 10, 24, -1, 40);
                else box.set(19, 24, 19 + wordW + 10, 40);
                c.drawRoundRect(box, 4, 4, tag);
                c.drawText(THINKING.equals(label) ? label + DOTS[dots] : label, box.left + 5, 35.5f, text);
            }
        } finally {
            arrowSurface.unlockCanvasAndPost(c);
        }
    }

    private void drawRing(float k) {
        Canvas c = ringSurface.lockCanvas(null);
        try {
            c.drawColor(0, PorterDuff.Mode.CLEAR);
            ring.setAlpha(Math.round(255 * (1f - k)));
            c.drawCircle(rs / 2f, rs / 2f, RING_R * d * (0.3f + 1.4f * k), ring);
        } finally {
            ringSurface.unlockCanvasAndPost(c);
        }
    }
}
