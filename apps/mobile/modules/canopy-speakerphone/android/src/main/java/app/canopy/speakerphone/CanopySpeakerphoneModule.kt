package app.canopy.speakerphone

import android.media.AudioDeviceInfo
import android.media.AudioManager
import android.os.Build
import androidx.annotation.RequiresApi
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import kotlinx.coroutines.launch

class CanopySpeakerphoneModule : Module() {
  private var route: SpeakerRoute? = null
  private var destroyed = false

  override fun definition() = ModuleDefinition {
    Name("CanopySpeakerphone")
    Events("onSpeakerLost")

    AsyncFunction("setEnabled") { enabled: Boolean ->
      if (enabled) enable() else release()
    }

    OnDestroy {
      synchronized(this@CanopySpeakerphoneModule) {
        destroyed = true
        runCatching { release() }
      }
    }
  }

  @Synchronized
  private fun enable() {
    if (destroyed || route != null) return
    val audio = checkNotNull(appContext.reactContext?.getSystemService(AudioManager::class.java))
    val speaker = SpeakerRoute(audio)
    val queue = appContext.modulesQueue
    speaker.select { lost ->
      queue.launch {
        if (releaseIfLost(lost)) sendEvent("onSpeakerLost")
      }
    }
    route = speaker
  }

  @Synchronized
  private fun releaseIfLost(speaker: SpeakerRoute): Boolean {
    if (speaker !== route || speaker.selected()) return false
    release()
    return true
  }

  @Synchronized
  private fun release() {
    route?.release()
    route = null
  }
}

private class SpeakerRoute(private val audio: AudioManager) {
  private val changeMode = audio.mode == AudioManager.MODE_NORMAL
  private var clearDevice: (() -> Unit)? = null

  @Suppress("DEPRECATION")
  fun select(onChange: (SpeakerRoute) -> Unit) {
    if (changeMode) audio.mode = AudioManager.MODE_IN_COMMUNICATION
    try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
        selectCommunicationDevice(onChange)
      } else {
        val previous = audio.isSpeakerphoneOn
        clearDevice = { audio.isSpeakerphoneOn = previous }
        audio.isSpeakerphoneOn = true
        check(selected())
      }
    } catch (error: Exception) {
      release()
      throw error
    }
  }

  @RequiresApi(Build.VERSION_CODES.S)
  private fun selectCommunicationDevice(onChange: (SpeakerRoute) -> Unit) {
    val speaker = audio.availableCommunicationDevices.first { it.type == AudioDeviceInfo.TYPE_BUILTIN_SPEAKER }
    check(audio.setCommunicationDevice(speaker))
    clearDevice = { audio.clearCommunicationDevice() }
    val listener = AudioManager.OnCommunicationDeviceChangedListener { onChange(this) }
    audio.addOnCommunicationDeviceChangedListener(Runnable::run, listener)
    clearDevice = {
      audio.removeOnCommunicationDeviceChangedListener(listener)
      audio.clearCommunicationDevice()
    }
  }

  @Suppress("DEPRECATION")
  fun selected(): Boolean = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
    audio.communicationDevice?.type == AudioDeviceInfo.TYPE_BUILTIN_SPEAKER
  } else {
    audio.isSpeakerphoneOn
  }

  fun release() {
    try {
      clearDevice?.invoke()
    } finally {
      // Withdraw our request even if a phone call temporarily owns the effective mode.
      if (changeMode) audio.mode = AudioManager.MODE_NORMAL
    }
  }
}
