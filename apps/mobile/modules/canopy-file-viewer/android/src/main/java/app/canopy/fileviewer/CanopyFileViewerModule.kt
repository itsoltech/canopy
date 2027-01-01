package app.canopy.fileviewer

import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Process
import androidx.core.content.FileProvider
import expo.modules.kotlin.Promise
import expo.modules.kotlin.exception.toCodedException
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import kotlinx.coroutines.launch
import java.io.File

private const val CREATE_DOCUMENT = 5729

class CanopyFileViewerModule : Module() {
  private var saving: Pair<File, Promise>? = null

  override fun definition() = ModuleDefinition {
    Name("CanopyFileViewer")

    AsyncFunction("preview") { uri: String, mime: String ->
      val activity = appContext.throwingActivity
      val file = cachedFile(uri)
      val content = FileProvider.getUriForFile(activity, "${activity.packageName}.FileSystemFileProvider", file)
      val intent = Intent(Intent.ACTION_VIEW).apply {
        setDataAndTypeAndNormalize(content, mime)
        addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
      }
      // Only the chosen activity gets read access, never every installed handler.
      if (intent.resolveActivity(activity.packageManager) == null) return@AsyncFunction false
      activity.startActivity(Intent.createChooser(intent, null))
      true
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("save") { uri: String, mime: String, promise: Promise ->
      check(saving == null)
      val file = cachedFile(uri)
      val intent = Intent(Intent.ACTION_CREATE_DOCUMENT).apply {
        addCategory(Intent.CATEGORY_OPENABLE)
        type = mime
        putExtra(Intent.EXTRA_TITLE, file.name)
      }
      appContext.throwingActivity.startActivityForResult(intent, CREATE_DOCUMENT)
      saving = file to promise
    }.runOnQueue(Queues.MAIN)

    OnActivityResult { activity, (request, result, intent) ->
      if (request != CREATE_DOCUMENT) return@OnActivityResult
      val (file, promise) = saving ?: return@OnActivityResult
      saving = null
      val destination = intent?.data
      if (result != Activity.RESULT_OK || destination == null) {
        promise.resolve(false)
        return@OnActivityResult
      }

      val context = activity.applicationContext
      appContext.backgroundCoroutineScope.launch {
        try {
          require(destination.scheme == "content")
          // A picker result must not turn Canopy's own provider access into a write on someone else's behalf.
          val authority = requireNotNull(destination.authority).substringAfterLast('@')
          val provider = context.packageManager.resolveContentProvider(authority, 0)
          require(provider?.applicationInfo?.uid != Process.myUid())
          val grant = context.checkUriPermission(
            destination, Process.myPid(), Process.myUid(), Intent.FLAG_GRANT_WRITE_URI_PERMISSION
          )
          require(grant == PackageManager.PERMISSION_GRANTED)
          file.inputStream().use { input ->
            checkNotNull(context.contentResolver.openOutputStream(destination, "wt")).use { output ->
              input.copyTo(output)
            }
          }
          promise.resolve(true)
        } catch (error: Exception) {
          promise.reject(error.toCodedException())
        }
      }
    }
  }

  private fun cachedFile(uri: String): File {
    val url = Uri.parse(uri)
    require(url.scheme == "file")
    val file = File(requireNotNull(url.path)).canonicalFile
    require(file.parentFile?.parentFile == File(appContext.cacheDirectory, "file-viewer").canonicalFile)
    return file
  }
}
