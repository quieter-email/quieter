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
        require(index >= 0 && source.isFile && source.length() > 0)
        val destination = File.createTempFile("page-", ".jpg", directory)
        try {
          val context = requireNotNull(appContext.reactContext)
          // A late binder call must never reopen a deleted file after a timeout.
          val result = ParcelFileDescriptor.open(source, ParcelFileDescriptor.MODE_READ_ONLY).use { input ->
            ParcelFileDescriptor.open(destination, ParcelFileDescriptor.MODE_WRITE_ONLY).use { output ->
              renderPage(context, input, index, output)
            }
          }
          check(result.getInt("count") > index && destination.length() > 0)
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

private fun renderPage(
  context: Context,
  input: ParcelFileDescriptor,
  index: Int,
  output: ParcelFileDescriptor
): Bundle {
  val renderer = CompletableFuture<IPdfPage>()
  val page = renderer.thenApplyAsync { service -> service.render(input, index, output) }
  val connection = object : ServiceConnection {
    override fun onServiceConnected(name: ComponentName, binder: IBinder) {
      renderer.complete(IPdfPage.Stub.asInterface(binder))
    }

    override fun onServiceDisconnected(name: ComponentName) {
      page.completeExceptionally(IllegalStateException("PDF preview stopped"))
    }

    override fun onBindingDied(name: ComponentName) {
      page.completeExceptionally(IllegalStateException("PDF preview connection lost"))
    }

    override fun onNullBinding(name: ComponentName) {
      page.completeExceptionally(IllegalStateException("PDF preview unavailable"))
    }
  }
  val intent = Intent(context, PdfPageService::class.java)
  val bound = context.bindService(intent, connection, Context.BIND_AUTO_CREATE)
  try {
    check(bound)
    return page.get(30, TimeUnit.SECONDS)
  } finally {
    page.cancel(false)
    renderer.cancel(false)
    context.unbindService(connection)
  }
}
