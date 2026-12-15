import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:flutter/foundation.dart';

import '../../core/errors/app_failure.dart';
import '../services/connectivity_guard.dart';
import '../../core/school/school_db.dart';

/// A staff member's or tutor's phone and photo (`profiles/{uid}`).
class UserProfile {
  final String phone;
  final Uint8List? photo;

  const UserProfile({this.phone = '', this.photo});
}

/// Reads and saves profile photos. Rules decide who may see whose.
class ProfileRepository {
  final FirebaseFirestore? _firestore;
  final FirebaseAuth? _auth;

  ProfileRepository({FirebaseFirestore? firestore, FirebaseAuth? auth})
      : _firestore = firestore,
        _auth = auth;

  FirebaseFirestore get _db => _firestore ?? SchoolDb.firestore;
  String? get _uid => (_auth ?? FirebaseAuth.instance).currentUser?.uid;

  /// Rises on every change, so avatars on screen reload.
  static final changes = ValueNotifier<int>(0);

  /// Keyed by viewer and target: what one account saw is not shown to another.
  static final Map<String, Future<Uint8List?>> _photos = {};

  static void _changed() {
    _photos.clear();
    changes.value++;
  }

  /// The photo, or null when there is none or this account may not see it.
  Future<Uint8List?> photoOf(String uid) {
    try {
      final key = '$_uid/$uid';
      return _photos[key] ??= _readPhoto(uid, key);
    } catch (_) {
      return Future.value(null);
    }
  }

  Future<Uint8List?> _readPhoto(String uid, String key) async {
    var failed = false;
    // Directors keep their photo in director_profiles.
    for (final collection in const ['profiles', 'director_profiles']) {
      try {
        final doc = await _db.collection(collection).doc(uid).get();
        final photo = doc.data()?['photo'];
        if (photo is Blob) return photo.bytes;
        if (doc.exists) return null;
      } catch (_) {
        failed = true;
      }
    }
    // Ask again next time after a failure.
    if (failed) _photos.remove(key);
    return null;
  }

  Future<UserProfile> fetchOwn() => _guard(() async {
        final data = (await _db.collection('profiles').doc(_uid).get()).data();
        final photo = data?['photo'];
        return UserProfile(
          phone: data?['phone'] as String? ?? '',
          photo: photo is Blob ? photo.bytes : null,
        );
      });

  Future<void> saveOwn(UserProfile profile) => _guard(() async {
        await _db.collection('profiles').doc(_uid).set({
          'phone': profile.phone.trim(),
          if (profile.photo != null) 'photo': Blob(profile.photo!),
          'updatedAt': FieldValue.serverTimestamp(),
        });
        _changed();
      });

  /// Call after a photo was saved somewhere else (the Director profile).
  static void refresh() => _changed();

  Future<T> _guard<T>(Future<T> Function() action) async {
    await ConnectivityGuard.requireOnline();
    try {
      return await action();
    } on FirebaseException catch (e) {
      throw StaffManagementFailure(
        e.code == 'permission-denied'
            ? 'You are not allowed to do that.'
            : e.code == 'not-found'
                ? 'There is no photo to remove.'
                : 'Could not reach the school server. Please try again.',
      );
    }
  }
}
