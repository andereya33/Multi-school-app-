import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:flutter/foundation.dart';

import '../../core/errors/app_failure.dart';
import '../services/connectivity_guard.dart';
import 'profile_repository.dart';
import '../../core/school/school_db.dart';

/// A student's own daily photo (`student_profiles/{studentKey}`). The official
/// photo is separate: see StudentBioRepository.
class StudentPhoto {
  final Uint8List? bytes;

  /// Taken down by the Registrar or Principal level: send another.
  final bool removed;

  const StudentPhoto({this.bytes, this.removed = false});
}

class StudentPhotoRepository {
  final FirebaseFirestore? _firestore;
  final FirebaseAuth? _auth;

  StudentPhotoRepository({FirebaseFirestore? firestore, FirebaseAuth? auth})
      : _firestore = firestore,
        _auth = auth;

  DocumentReference<Map<String, dynamic>> _doc(String key) =>
      (_firestore ?? SchoolDb.firestore)
          .collection('student_profiles')
          .doc(key);

  /// Keyed by viewer and student, so lists read each photo once.
  static final Map<String, Future<Uint8List?>> _photos = {};
  static int _version = -1;

  Future<StudentPhoto> load(String key) async {
    final data = (await _doc(key).get()).data();
    final photo = data?['photo'];
    return StudentPhoto(
      bytes: photo is Blob ? photo.bytes : null,
      removed: data?['removed'] == true,
    );
  }

  /// The photo for staff views, or null when there is none or it is not shown
  /// to this account.
  Future<Uint8List?> photoOf(String key) {
    if (_version != ProfileRepository.changes.value) {
      _photos.clear();
      _version = ProfileRepository.changes.value;
    }
    try {
      final viewer = (_auth ?? FirebaseAuth.instance).currentUser?.uid;
      return _photos['$viewer/$key'] ??=
          load(key).then((p) => p.bytes, onError: (_) {
        _photos.remove('$viewer/$key');
        return null;
      });
    } catch (_) {
      return Future.value(null);
    }
  }

  /// The student's own change; null removes the photo.
  Future<void> saveOwn(String key, Uint8List? photo) => _write(
        () => _doc(key).set({
          if (photo != null) 'photo': Blob(photo),
          'updatedAt': FieldValue.serverTimestamp(),
        }),
      );

  Future<void> _write(Future<void> Function() action) async {
    await ConnectivityGuard.requireOnline();
    try {
      await action();
    } on FirebaseException catch (e) {
      throw StaffManagementFailure(
        e.code == 'permission-denied'
            ? 'You are not allowed to do that.'
            : e.code == 'not-found'
                ? 'There is no photo to remove.'
                : 'Could not reach the school server. Please try again.',
      );
    }
    ProfileRepository.refresh();
  }
}
