import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:firebase_auth/firebase_auth.dart';

import '../../core/errors/app_failure.dart';
import '../models/school_bio.dart';
import '../services/connectivity_guard.dart';
import '../../core/school/school_db.dart';

/// The school bio and each Director's own profile.
class SchoolRepository {
  final FirebaseFirestore _firestore;
  final FirebaseAuth _auth;

  SchoolRepository({FirebaseFirestore? firestore, FirebaseAuth? auth})
      : _firestore = firestore ?? SchoolDb.firestore,
        _auth = auth ?? FirebaseAuth.instance;

  DocumentReference<Map<String, dynamic>> get _bio =>
      _firestore.collection('school').doc('bio');

  DocumentReference<Map<String, dynamic>> _profile(String uid) =>
      _firestore.collection('director_profiles').doc(uid);

  String get _uid {
    final uid = _auth.currentUser?.uid;
    if (uid == null) {
      throw const UnauthorizedActionFailure('Please sign in again.');
    }
    return uid;
  }

  Future<SchoolBio> fetchBio() => _guard(() async {
        final data = (await _bio.get()).data();
        if (data == null) return const SchoolBio();
        return SchoolBio.fromMap(data, logo: (data['logo'] as Blob?)?.bytes);
      });

  /// Live; offline it serves the copy saved on the phone.
  Stream<bool> watchUhpabAccredited() => _bio.snapshots().map((doc) {
        final data = doc.data();
        return data != null && SchoolBio.fromMap(data).isUhpabAccredited;
      });

  Future<void> saveBio(SchoolBio bio) async {
    await ConnectivityGuard.requireOnline();
    final uid = _uid;
    await _guard(() => _bio.set({
          ...bio.toMap(),
          if (bio.logo != null) 'logo': Blob(bio.logo!),
          'updatedAt': FieldValue.serverTimestamp(),
          'updatedBy': uid,
        }));
  }

  Future<DirectorProfile> fetchOwnProfile() => _guard(() async {
        final data = (await _profile(_uid).get()).data();
        if (data == null) return const DirectorProfile();
        return DirectorProfile(
          phone: data['phone'] as String? ?? '',
          address: data['address'] as String? ?? '',
          photo: (data['photo'] as Blob?)?.bytes,
        );
      });

  Future<void> saveOwnProfile(DirectorProfile profile) async {
    await ConnectivityGuard.requireOnline();
    final uid = _uid;
    await _guard(() => _profile(uid).set({
          'phone': profile.phone.trim(),
          'address': profile.address.trim(),
          if (profile.photo != null) 'photo': Blob(profile.photo!),
          'updatedAt': FieldValue.serverTimestamp(),
        }));
  }

  Future<T> _guard<T>(Future<T> Function() action) async {
    try {
      return await action();
    } on AppFailure {
      rethrow;
    } on FirebaseException catch (e) {
      throw StaffManagementFailure(
        e.code == 'permission-denied'
            ? 'You are not allowed to do that.'
            : 'Could not reach the school server. Please try again.',
      );
    }
  }
}
