import 'dart:async';
import 'dart:io';
import 'package:path_provider/path_provider.dart';
import 'package:shared_preferences/shared_preferences.dart';
import '../../core/school/school_db.dart';

/// Removes what a signed-out person left on the phone: saved records and
/// downloaded files. Every step is best effort; sign-out never waits on it.
class LocalDataCleaner {
  static const _wipePendingKey = 'wipe_saved_records_pending';
  static const _wipeUidKey = 'wipe_saved_records_uid';

  /// True when every change saved on the phone has reached the server (or
  /// there is nothing to wait for). Call BEFORE signing out: the queue belongs
  /// to the signed-in person. Offline it gives up after a few seconds and
  /// returns false, so the caller can keep the saved records instead of
  /// wiping changes that were never sent.
  static Future<bool> pendingWritesSent({
    Duration wait = const Duration(seconds: 6),
  }) async {
    try {
      await SchoolDb.firestore.waitForPendingWrites().timeout(wait);
      return true;
    } on TimeoutException {
      return false;
    } catch (_) {
      // Firestore not running: nothing is waiting to be sent.
      return true;
    }
  }

  /// Files go now. The saved records are cleared when the app next starts,
  /// because Firestore can only clear them before it is in use. [uid] is who
  /// signed out: signing back in as the same person cancels the clearing.
  /// With [keepRecords] (changes not sent yet) the records are not marked for
  /// clearing, so those changes survive and are sent when that person next
  /// signs in online.
  static Future<void> afterSignOut({
    String? uid,
    bool keepRecords = false,
  }) async {
    if (!keepRecords) {
      try {
        final prefs = await SharedPreferences.getInstance();
        await prefs.setBool(_wipePendingKey, true);
        if (uid != null) {
          await prefs.setString(_wipeUidKey, uid);
        } else {
          await prefs.remove(_wipeUidKey);
        }
      } catch (_) {
        // Unavailable: files are still removed below.
      }
    }
    await deleteDownloadedFiles();
  }

  /// Call when [uid] has signed in. If the clearing was marked by this same
  /// person, they are back and their saved records are theirs: cancel it, so
  /// a restart does not wipe what they rely on offline.
  static Future<void> afterSignIn(String uid) async {
    try {
      final prefs = await SharedPreferences.getInstance();
      if (prefs.getBool(_wipePendingKey) == true &&
          prefs.getString(_wipeUidKey) == uid) {
        await prefs.remove(_wipePendingKey);
        await prefs.remove(_wipeUidKey);
      }
    } catch (_) {}
  }

  /// Call at start-up, before any Firestore read.
  static Future<void> clearSavedRecordsIfPending() async {
    try {
      final prefs = await SharedPreferences.getInstance();
      if (prefs.getBool(_wipePendingKey) != true) return;
      await SchoolDb.firestore.clearPersistence();
      await prefs.remove(_wipePendingKey);
      await prefs.remove(_wipeUidKey);
    } catch (_) {
      // Stays pending and is tried again at the next start.
    }
  }

  /// Plain files only, in the documents and temporary folders. Folders that
  /// other packages keep there are left alone.
  static Future<void> deleteDownloadedFiles() async {
    for (final getDir in [
      getApplicationDocumentsDirectory,
      getTemporaryDirectory,
    ]) {
      try {
        final dir = await getDir();
        await for (final entity in dir.list(followLinks: false)) {
          if (entity is File) {
            try {
              await entity.delete();
            } catch (_) {}
          }
        }
      } catch (_) {}
    }
  }
}
