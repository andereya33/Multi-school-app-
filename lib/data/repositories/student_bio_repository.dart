import 'dart:typed_data';

import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:firebase_auth/firebase_auth.dart';
import '../../core/errors/app_failure.dart';
import '../models/pending_action.dart';
import '../services/connectivity_guard.dart';
import '../services/verification_gate.dart';
import '../../core/school/school_db.dart';

/// Private bio data; the parents' fee check uses it.
class StudentBioRepository {
  static const _gate = VerificationGate();

  final FirebaseFirestore _firestore;
  final FirebaseAuth _auth;

  StudentBioRepository({FirebaseFirestore? firestore, FirebaseAuth? auth})
      : _firestore = firestore ?? SchoolDb.firestore,
        _auth = auth ?? FirebaseAuth.instance;

  static const fields = [
    'dateOfBirth',
    'district',
    'village',
    'primarySchool',
    'secondarySchool',
  ];

  /// What a re-entry copies to the new student number: the saved text fields,
  /// or null if there is no usable bio record (the rules need a date of
  /// birth in the form 2001-03-27 on every saved record).
  static Map<String, String>? copyable(Map<String, dynamic>? data) {
    if (data == null) return null;
    final dateOfBirth = data['dateOfBirth'];
    if (dateOfBirth is! String ||
        !RegExp(r'^[0-9]{4}-[0-9]{2}-[0-9]{2}$').hasMatch(dateOfBirth)) {
      return null;
    }
    return {
      for (final f in fields)
        if (data[f] is String) f: data[f] as String,
    };
  }

  /// [key]: bioKey or payment code.
  DocumentReference<Map<String, dynamic>> _doc(String key) =>
      _firestore.collection('student_bio').doc(key);

  /// Blank values if nothing has been recorded.
  Future<Map<String, String>> load(String key) async {
    try {
      final data = (await _doc(key).get()).data() ?? {};
      return {for (final f in fields) f: data[f] as String? ?? ''};
    } on FirebaseException {
      throw const FeeFailure(
        'Could not load the bio data. Check your connection and try again.',
      );
    }
  }

  /// The Registrar's official photo, printed on documents. Null when there is
  /// none or this account may not read bio data.
  Future<Uint8List?> officialPhoto(String key) async {
    try {
      final photo = (await _doc(key).get()).data()?['officialPhoto'];
      return photo is Blob ? photo.bytes : null;
    } on FirebaseException {
      return null;
    }
  }

  /// Null removes it. The bio data must have been saved first.
  Future<void> saveOfficialPhoto(String key, Uint8List? photo) async {
    await ConnectivityGuard.requireOnline();
    final uid = _auth.currentUser?.uid;
    if (uid == null) {
      throw const UnauthorizedActionFailure('Please sign in again.');
    }
    try {
      await _doc(key).update({
        'officialPhoto': photo == null ? FieldValue.delete() : Blob(photo),
        'updatedBy': uid,
        'updatedAt': FieldValue.serverTimestamp(),
      });
    } on FirebaseException catch (e) {
      throw FeeFailure(
        e.code == 'not-found'
            ? 'Save the bio data first, then add the photo.'
            : e.code == 'permission-denied'
                ? 'Not saved. Save the bio data first; only the Registrar '
                    'sets this photo.'
                : 'Could not save the photo. Check your connection.',
      );
    }
  }

  Future<void> save(String key, Map<String, String> values) async {
    await ConnectivityGuard.requireOnline();
    final uid = _auth.currentUser?.uid;
    if (uid == null) {
      throw const UnauthorizedActionFailure('Please sign in again.');
    }
    // The Registrar's, or an assistant's (it waits for approval while the
    // Registrar's Auto-verify is off).
    await _gate.hold(
      PendingType.studentBio,
      target: 'student_bio/$key',
      summary: 'Edit bio data ($key)',
      payload: () => {
        'key': key,
        'values': {for (final f in fields) f: values[f]!.trim()},
      },
    );
    try {
      await _doc(key).set({
        for (final f in fields) f: values[f]!.trim(),
        'updatedBy': uid,
        'updatedAt': FieldValue.serverTimestamp(),
        // Merged: the official photo stays.
      }, SetOptions(merge: true));
    } on FirebaseException {
      throw const FeeFailure(
        'Could not save. Check your connection and permissions.',
      );
    }
  }
}
