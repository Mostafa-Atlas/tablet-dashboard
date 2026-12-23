package dev.tabletdashboard.kiosk;

import android.content.ContentResolver;
import android.graphics.BitmapFactory;
import android.net.Uri;
import android.webkit.WebResourceResponse;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.UUID;

final class SharedVisual {
    static final String PREFIX = "/.tablet-visual/";
    private static final int MAX_BYTES = 16 * 1024 * 1024;
    private static final int MAX_PIXELS = 40_000_000;
    private static final List<String> IMAGE_TYPES = Arrays.asList("image/png", "image/jpeg", "image/webp", "image/gif");

    final String path = PREFIX + UUID.randomUUID();
    private final byte[] bytes;
    private final String type;

    private SharedVisual(byte[] bytes, String type) {
        this.bytes = bytes;
        this.type = type;
    }

    static SharedVisual read(ContentResolver resolver, Uri uri) throws IOException {
        if (uri == null || !ContentResolver.SCHEME_CONTENT.equals(uri.getScheme())) throw new IOException("Missing shared image");
        byte[] bytes;
        try (InputStream input = resolver.openInputStream(uri)) {
            if (input == null) throw new IOException("Image unavailable");
            ByteArrayOutputStream output = new ByteArrayOutputStream();
            byte[] chunk = new byte[16384];
            for (int count; (count = input.read(chunk)) != -1;) {
                if (Thread.currentThread().isInterrupted() || output.size() + count > MAX_BYTES) throw new IOException("Image too large or canceled");
                output.write(chunk, 0, count);
            }
            bytes = output.toByteArray();
        }
        BitmapFactory.Options bounds = new BitmapFactory.Options();
        bounds.inJustDecodeBounds = true;
        BitmapFactory.decodeByteArray(bytes, 0, bytes.length, bounds);
        if (bounds.outMimeType == null || !IMAGE_TYPES.contains(bounds.outMimeType) || bounds.outWidth <= 0
                || bounds.outHeight <= 0 || (long) bounds.outWidth * bounds.outHeight > MAX_PIXELS) throw new IOException("Unsupported image");
        return new SharedVisual(bytes, bounds.outMimeType);
    }

    static WebResourceResponse respond(SharedVisual visual, String requestedPath) {
        if (visual != null && visual.path.equals(requestedPath)) {
            return new WebResourceResponse(visual.type, null, 200, "OK", Collections.singletonMap("Cache-Control", "no-store"), new ByteArrayInputStream(visual.bytes));
        }
        return new WebResourceResponse("text/plain", "UTF-8", 404, "Not Found", Collections.singletonMap("Cache-Control", "no-store"), null);
    }
}
