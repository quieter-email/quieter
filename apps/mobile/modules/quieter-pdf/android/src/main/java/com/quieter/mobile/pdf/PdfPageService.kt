package com.quieter.mobile.pdf

import android.app.Service
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.pdf.PdfRenderer
import android.os.Bundle
import android.os.ParcelFileDescriptor
import android.util.Base64
import java.io.ByteArrayOutputStream

// An attachment is untrusted. Only the two descriptors cross into this isolated process.
class PdfPageService : Service() {
  override fun onBind(intent: Intent) = object : IPdfPage.Stub() {
    override fun render(source: ParcelFileDescriptor, index: Int, destination: ParcelFileDescriptor): Bundle {
      ParcelFileDescriptor.AutoCloseOutputStream(destination).use { output ->
        source.use {
          PdfRenderer(source).use { document ->
            val count = document.pageCount
            require(index in 0 until count) { "Invalid PDF page" }
            val result = Bundle().apply { putInt("count", count) }
            document.openPage(index).use { page ->
              require(page.width > 0 && page.height > 0)
              // Bound the uncompressed ARGB surface to 16 MiB, even for poster-sized pages.
              val scale = 2048.0 / maxOf(page.width, page.height)
              val bitmap = Bitmap.createBitmap(
                (page.width * scale).toInt().coerceAtLeast(1),
                (page.height * scale).toInt().coerceAtLeast(1),
                Bitmap.Config.ARGB_8888
              )
              try {
                bitmap.eraseColor(Color.WHITE)
                page.render(bitmap, null, null, PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY)
                check(bitmap.compress(Bitmap.CompressFormat.JPEG, 92, output))
                if (index == 0) {
                  val thumbnail = Bitmap.createScaledBitmap(
                    bitmap, (bitmap.width / 16).coerceAtLeast(1), (bitmap.height / 16).coerceAtLeast(1), true
                  )
                  val bytes = ByteArrayOutputStream()
                  if (thumbnail.compress(Bitmap.CompressFormat.JPEG, 85, bytes)) {
                    result.putString("thumbnail", Base64.encodeToString(bytes.toByteArray(), Base64.NO_WRAP))
                  }
                  thumbnail.recycle()
                }
              } finally {
                bitmap.recycle()
              }
            }
            return result
          }
        }
      }
    }
  }
}
