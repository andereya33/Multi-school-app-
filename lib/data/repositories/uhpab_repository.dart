import 'dart:io';
import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:firebase_auth/firebase_auth.dart';
import '../../core/errors/app_failure.dart';
import '../../core/utils/student_number.dart';
import '../models/pending_action.dart';
import '../models/uhpab.dart';
import '../services/storage_service.dart';
import '../services/verification_gate.dart';
import '../services/connectivity_guard.dart';
import '../../core/school/school_db.dart';

/// Staff access to UHPAB results; students use UhpabService.
class UhpabRepository {
  final FirebaseFirestore _firestore = SchoolDb.firestore;
  final StorageService _storage = StorageService();

  DocumentReference<Map<String, dynamic>> _doc(String studentNumber) => _firestore
      .collection('uhpab_results')
      .doc(StudentNumber.bioKey(studentNumber));

  static String pathOf(String studentNumber, UhpabDocument document) =>
      'uhpab/${StudentNumber.bioKey(studentNumber)}/${document.id}/${document.name}';

  Stream<UhpabResults> watch(String studentNumber) => _doc(studentNumber)
      .snapshots()
      .map((s) => UhpabResults.fromRecord(s.data()));

  static const _gate = VerificationGate();

  Future<void> _hold(
    PendingType type,
    String studentNumber,
    String what,
    Map<String, Object?> details,
  ) =>
      _gate.hold(
        type,
        target: 'uhpab_results',
        summary: '${type.label}: $what for $studentNumber',
        payload: () => {'studentNumber': studentNumber, ...details},
      );

  Future<void> saveUnit(String studentNumber, UhpabUnit unit) async {
    await _hold(PendingType.uhpabUnitSave, studentNumber, unit.subjectName, {
      'subjectId': unit.subjectId,
      'unit': unit.toMap(),
    });
    // A saved mark is a draft: taking the subject off `publishedUnits` is
    // allowed to every writer; adding to it is the Registrar's, through
    // Publish results only.
    await _set(
      studentNumber,
      'units',
      unit.subjectId,
      {...unit.toMap(), 'published': false},
      unpublish: unit.subjectId,
    );
  }

  Future<void> deleteUnit(String studentNumber, String subjectId) async {
    await _hold(PendingType.uhpabUnitDelete, studentNumber, subjectId, {
      'subjectId': subjectId,
    });
    await _set(
      studentNumber,
      'units',
      subjectId,
      FieldValue.delete(),
      unpublish: subjectId,
    );
  }

  Future<void> saveDocument(String studentNumber, UhpabDocument document) async {
    await _hold(PendingType.uhpabFileSave, studentNumber, document.title, {
      'id': document.id,
      'document': document.toMap(),
    });
    await _set(studentNumber, 'documents', document.id, document.toMap());
  }

  /// Uploads [file] and lists it as a draft.
  Future<void> addDocument(
    String studentNumber,
    File file,
    String fileName,
  ) async {
    final document = UhpabDocument(
      id: DateTime.now().millisecondsSinceEpoch.toString(),
      name: UhpabDocument.safeName(fileName),
      title: fileName,
    );
    await _storage.uploadFile(file: file, storagePath: pathOf(studentNumber, document));
    try {
      await saveDocument(studentNumber, document);
    } on AppFailure {
      // Not listed, so nothing would ever show or remove the file.
      await _storage.deleteFile(pathOf(studentNumber, document)).catchError((_) {});
      rethrow;
    }
  }

  /// Unlists first, so a failure can never leave a listed file missing.
  Future<void> deleteDocument(String studentNumber, UhpabDocument document) async {
    await _hold(PendingType.uhpabFileDelete, studentNumber, document.title, {
      'id': document.id,
      'document': document.toMap(),
    });
    await _set(studentNumber, 'documents', document.id, FieldValue.delete());
    await _storage.deleteFile(pathOf(studentNumber, document));
  }

  /// Student numbers' keys the Bursar has allowed.
  Stream<Set<String>> watchAllowed() => _firestore
      .collection('result_clearance')
      .where('allowed', isEqualTo: true)
      .snapshots()
      .map((s) => {for (final d in s.docs) d.id});

  Future<void> setAllowed(String studentNumber, bool allowed) => _write((uid) {
        return _firestore
            .collection('result_clearance')
            .doc(StudentNumber.bioKey(studentNumber))
            .set({
          'studentNumber': studentNumber,
          'allowed': allowed,
          'updatedBy': uid,
          'updatedAt': FieldValue.serverTimestamp(),
        });
      });

  /// Writes one course unit or document and leaves the others alone. With
  /// [unpublish], that subject also comes off `publishedUnits`.
  Future<void> _set(
    String studentNumber,
    String map,
    String id,
    Object value, {
    String? unpublish,
  }) =>
      _write((uid) {
        return _doc(studentNumber).set(
          {
            'studentNumber': studentNumber,
            map: {id: value},
            if (unpublish != null)
              'publishedUnits': FieldValue.arrayRemove([unpublish]),
            'updatedBy': uid,
            'updatedAt': FieldValue.serverTimestamp(),
          },
          SetOptions(
            mergeFields: [
              'studentNumber',
              FieldPath([map, id]),
              if (unpublish != null) 'publishedUnits',
              'updatedBy',
              'updatedAt',
            ],
          ),
        );
      });

  Future<void> _write(Future<void> Function(String uid) write) async {
    await ConnectivityGuard.requireOnline();
    final uid = FirebaseAuth.instance.currentUser?.uid;
    if (uid == null) {
      throw const UnauthorizedActionFailure('Please sign in again.');
    }
    try {
      await write(uid);
    } on FirebaseException {
      throw const CourseworkFailure(
        'Could not save. Check your connection and permissions.',
      );
    }
  }
}
