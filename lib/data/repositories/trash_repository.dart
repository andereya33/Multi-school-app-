import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:firebase_auth/firebase_auth.dart';

import '../../core/errors/app_failure.dart';
import '../models/pending_action.dart';
import '../models/semester_end.dart';
import '../models/trash_item.dart';
import '../services/connectivity_guard.dart';
import '../services/verification_gate.dart';
import '../../core/school/school_db.dart';

/// `trash` and `settings/semester`. Reading, restoring and emptying are the
/// Registrar's alone (rules); moving something in is also an assistant's,
/// which waits for the Registrar while his Auto-verify is off. The Worker
/// empties Trash after the semester end date.
class TrashRepository {
  static const _gate = VerificationGate();

  final FirebaseFirestore _firestore;
  final FirebaseAuth _auth;

  TrashRepository({FirebaseFirestore? firestore, FirebaseAuth? auth})
      : _firestore = firestore ?? SchoolDb.firestore,
        _auth = auth ?? FirebaseAuth.instance;

  /// A batch holds at most 500 writes; stay well under.
  static const int _chunk = 400;

  CollectionReference<Map<String, dynamic>> get _trash =>
      _firestore.collection('trash');

  DocumentReference<Map<String, dynamic>> get _semester =>
      _firestore.collection('settings').doc('semester');

  String get _uid {
    final uid = _auth.currentUser?.uid;
    if (uid == null) {
      throw const UnauthorizedActionFailure('Please sign in again.');
    }
    return uid;
  }

  /// Newest first. Items of a kind this app does not know are left out.
  Stream<List<TrashItem>> watchAll() => _trash.snapshots().map(
        (snap) => TrashItem.sorted([
          for (final d in snap.docs)
            if (TrashItem.fromMap(d.id, d.data()) case final item?) item,
        ]),
      );

  /// A document's name or title, else [id].
  static String labelOf(Map<String, dynamic> data, String id) {
    for (final key in ['name', 'title']) {
      final value = data[key];
      if (value is String && value.trim().isNotEmpty) return value;
    }
    return id;
  }

  /// Adds the move to Trash to [batch]: the item is written and [original] is
  /// deleted together, so a failed delete never loses the data. [data] is what
  /// the original held (or should read as when restored).
  void stage(
    WriteBatch batch, {
    required TrashKind kind,
    required DocumentReference<Map<String, dynamic>> original,
    required Map<String, dynamic> data,
    required String label,
  }) {
    // A report's item has a fixed id, which the report's delete rule checks.
    final ref = kind == TrashKind.disciplineReport
        ? _trash.doc('discipline_report_${original.id}')
        : _trash.doc();
    batch
      ..set(ref, {
        'kind': kind.wire,
        'label': label.trim().isEmpty ? original.id : label.trim(),
        'originalPath': original.path,
        'snapshot': data,
        'deletedBy': _uid,
        'deletedAt': FieldValue.serverTimestamp(),
      })
      ..delete(original);
  }

  /// Moves one document to Trash. Nothing happens if it is already gone. The
  /// label defaults to the document's name or title, then its id.
  Future<void> moveToTrash({
    required TrashKind kind,
    required String id,
    String? label,
  }) async {
    final original = _firestore.collection(kind.collection).doc(id);
    final type = switch (kind) {
      TrashKind.subject => PendingType.subjectDelete,
      TrashKind.timetable => PendingType.timetableDelete,
      TrashKind.tutorAssignment => PendingType.assignmentRemove,
      // A report is ignored through the inbox, which holds it itself.
      TrashKind.disciplineReport => null,
    };
    if (type != null) {
      await ConnectivityGuard.requireOnline();
      await _gate.holdLazy(
        type,
        target: original.path,
        summary: () async {
          String name = label ?? id;
          if (label == null) {
            try {
              final data = (await original.get()).data();
              if (data != null) name = labelOf(data, id);
            } on FirebaseException {
              // The id will do.
            }
          }
          return '${type.label}: "$name" (moves to Trash)';
        },
        payload: () => {'id': id},
      );
    }
    await _run(() async {
      final found = await original.get();
      final data = found.data();
      if (!found.exists || data == null) return;
      final batch = _firestore.batch();
      stage(
        batch,
        kind: kind,
        original: original,
        data: data,
        label: label ?? labelOf(data, id),
      );
      await batch.commit();
    }, 'Could not delete. Check your connection and permissions.');
  }

  /// Recreates the original and removes the item, in one batch. Refuses when
  /// something now sits at the original's path.
  Future<void> restore(TrashItem item) async {
    final uid = _uid;
    final original = _firestore.doc(item.originalPath);
    await _run(() async {
      if ((await original.get()).exists) {
        throw UnknownFailure(
          '"${item.label}" cannot be restored because a ${item.kind.label.toLowerCase()} '
          'with the same ID exists again. Delete or rename that one first.',
        );
      }
      final batch = _firestore.batch()
        ..set(
          original,
          TrashRestore.prepare(
            item,
            uid: uid,
            serverTime: FieldValue.serverTimestamp(),
          ),
        )
        ..delete(_trash.doc(item.id));
      await batch.commit();
    }, _restoreFailure(item));
  }

  /// Restores each item on its own, so one that cannot be restored does not
  /// stop the others. Returns the labels of those that failed.
  Future<({int restored, List<String> failed})> restoreAll(
    Iterable<TrashItem> items,
  ) async {
    var restored = 0;
    final failed = <String>[];
    for (final item in items) {
      try {
        await restore(item);
        restored++;
      } on AppFailure {
        failed.add(item.label);
      }
    }
    return (restored: restored, failed: failed);
  }

  /// Deletes [items] for good.
  Future<void> empty(Iterable<TrashItem> items) async {
    final list = items.toList();
    await _run(() async {
      for (var i = 0; i < list.length; i += _chunk) {
        final batch = _firestore.batch();
        for (final item in list.skip(i).take(_chunk)) {
          batch.delete(_trash.doc(item.id));
        }
        await batch.commit();
      }
    }, 'Could not empty Trash. Check your connection and permissions.');
  }

  /// The semester end date, live; null date while none is set.
  Stream<SemesterEnd> watchSemester() => _semester
      .snapshots()
      .map((snap) => SemesterEnd.fromMap(snap.data()));

  /// Sets the date. The Worker's own markers on the document are not touched.
  Future<void> setSemesterEnd(DateTime date) => _run(
        () => _semester.set({
          'endsOn': SemesterEnd.format(date),
          'updatedBy': _uid,
          'updatedAt': FieldValue.serverTimestamp(),
        }, SetOptions(merge: true)),
        'Could not save the date. Check your connection and permissions.',
      );

  String _restoreFailure(TrashItem item) =>
      item.kind == TrashKind.tutorAssignment
          ? 'Could not restore. The tutor or the subject may be missing; '
              'restore the subject first.'
          : 'Could not restore. Check your connection and permissions.';

  Future<void> _run(Future<void> Function() write, String failure) async {
    await ConnectivityGuard.requireOnline();
    try {
      await write();
    } on FirebaseException {
      throw UnknownFailure(failure);
    }
  }
}
