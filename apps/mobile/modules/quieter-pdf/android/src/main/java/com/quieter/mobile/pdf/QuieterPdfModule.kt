package com.quieter.mobile.pdf

import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.ServiceConnection
import android.net.Uri
import android.os.Bundle
import android.os.IBinder
import android.os.ParcelFileDescriptor
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File
import java.net.URI
import java.util.concurrent.CompletableFuture
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

class QuieterPdfModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("QuieterPdf")

    AsyncFunction("render") Coroutine { uri: String, index: Int ->
      withContext(Dispatchers.IO) {
        val source = File(URI(uri)).canonicalFile
        val directory = requireNotNull(source.parentFile)
        require(directory.parentFile == appContext.cacheDirectory.canonicalFile)
        require(directory.name.startsWith("quieter-attachment-"))
        val destination = File.createTempFile("page-", ".jpg", directory)
        try {
          val context = requireNotNull(appContext.reactContext)
          val result = renderPage(context, source, index, destination)
          mapOf(
            "uri" to Uri.fromFile(destination).toString(),
            "count" to result.getInt("count"),
            "thumbnail" to result.getString("thumbnail")?.let { "data:image/jpeg;base64,$it" }
          )
        } catch (error: Exception) {
          destination.delete()
          throw error
        }
      }
    }
  }
}

private fun renderPage(context: Context, source: File, index: Int, destination: File): Bundle {
  val renderer = CompletableFuture<IPdfPage>()
  val connection = object : ServiceConnection {
    override fun onServiceConnected(name: ComponentName, binder: IBinder) {
      renderer.complete(IPdfPage.Stub.asInterface(binder))
    }
    override fun onServiceDisconnected(name: ComponentName) {
      renderer.completeExceptionally(IllegalStateException("PDF preview stopped"))
    }
  }
  val intent = Intent(context, PdfPageService::class.java)
  check(context.bindService(intent, connection, Context.BIND_AUTO_CREATE))
  try {
    return renderer.thenApplyAsync { service ->
      ParcelFileDescriptor.open(source, ParcelFileDescriptor.MODE_READ_ONLY).use { input ->
        ParcelFileDescriptor.open(destination, ParcelFileDescriptor.MODE_WRITE_ONLY).use { output ->
          service.render(input, index, output)
        }
      }
    }.get(30, TimeUnit.SECONDS)
  } finally {
    context.unbindService(connection)
  }
}
