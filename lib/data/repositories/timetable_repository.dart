import '../models/pending_action.dart';
import '../services/verification_gate.dart';
import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:firebase_auth/firebase_auth.dart';
import '../../core/errors/app_failure.dart';
import '../models/timetable.dart';
import '../models/trash_item.dart';
import 'trash_repository.dart';
import '../services/connectivity_guard.dart';
import '../../core/school/school_db.dart';

/// Timetables; one-shot reads to save quota.
class TimetableRepository {
  final FirebaseFirestore _firestore;
  final FirebaseAuth _auth;

  TimetableRepository({FirebaseFirestore? firestore, FirebaseAuth? auth})
      : _firestore = firestore ?? SchoolDb.firestore,
        _auth = auth ?? FirebaseAuth.instance;

  CollectionReference<Map<String, dynamic>> get _col =>
      _firestore.collection('timetables');

  String _uid() {
    final uid = _auth.currentUser?.uid;
    if (uid == null) {
      throw const UnauthorizedActionFailure('Please sign in again.');
    }
    return uid;
  }

  /// All, drafts included (Registrar, Principal).
  Future<List<Timetable>> fetchAll({int limit = 100}) async {
    final snap =
        await _col.orderBy('updatedAt', descending: true).limit(limit).get();
    return snap.docs.map(Timetable.fromFirestore).toList();
  }

  /// The newest drafts (not yet published). Registrar and Principal only.
  Future<List<Timetable>> fetchDrafts({int limit = 5}) async {
    final snap = await _col
        .where('status', isEqualTo: 'draft')
        .orderBy('updatedAt', descending: true)
        .limit(limit)
        .get();
    return snap.docs.map(Timetable.fromFirestore).toList();
  }

  /// Published timetables listed for the given audiences.
  Future<List<Timetable>> fetchPublished({
    required List<TimetableAudience> audiences,
    int limit = 50,
  }) async {
    final snap = await _col
        .where('status', isEqualTo: 'published')
        .where('audience', whereIn: audiences.map((a) => a.value).toList())
        .orderBy('updatedAt', descending: true)
        .limit(limit)
        .get();
    return snap.docs.map(Timetable.fromFirestore).toList();
  }

  Future<Timetable?> get(String id) async {
    final doc = await _col.doc(id).get();
    if (!doc.exists) return null;
    return Timetable.fromFirestore(doc);
  }

  /// Creates a new DRAFT from [timetable] and returns its id.
  Future<String> create(Timetable timetable) async {
    await ConnectivityGuard.requireOnline();
    final uid = _uid();
    await const VerificationGate().hold(
      PendingType.timetableCreate,
      target: 'timetable',
      summary: 'New timetable "${timetable.title}"',
      payload: () => {'timetable': timetable.toCreateMap()},
    );
    try {
      final ref = await _col.add({
        ...timetable.toCreateMap(),
        'status': TimetableStatus.draft.name,
        'createdBy': uid,
        'createdAt': FieldValue.serverTimestamp(),
        'updatedAt': FieldValue.serverTimestamp(),
        'updatedBy': uid,
      });
      return ref.id;
    } catch (e) {
      throw _mapError(e);
    }
  }

  Future<void> save(Timetable timetable) async {
    await ConnectivityGuard.requireOnline();
    final uid = _uid();
    await const VerificationGate().hold(
      PendingType.timetableSave,
      target: timetable.id,
      summary: 'Edit the timetable "${timetable.title}"',
      payload: () => {
        'id': timetable.id,
        // Refused on approval if someone saved a newer version meanwhile.
        'basedOn': timetable.updatedAt?.millisecondsSinceEpoch,
        'timetable': timetable.toCreateMap(),
      },
    );
    try {
      await _col.doc(timetable.id).update({
        ...timetable.toUpdateMap(),
        'updatedAt': FieldValue.serverTimestamp(),
        'updatedBy': uid,
      });
    } catch (e) {
      throw _mapError(e);
    }
  }

  Future<void> setStatus(String id, TimetableStatus status) async {
    await ConnectivityGuard.requireOnline();
    final uid = _uid();
    await const VerificationGate().holdLazy(
      PendingType.timetableStatus,
      target: id,
      summary: () async =>
          '${status == TimetableStatus.published ? 'Publish' : 'Unpublish'} '
          'the timetable '
          '"${await recordLabel('timetables/$id', field: 'title')}"',
      payload: () => {'id': id, 'status': status.name},
    );
    try {
      await _col.doc(id).update({
        'status': status.name,
        if (status == TimetableStatus.published)
          'publishedAt': FieldValue.serverTimestamp(),
        'updatedAt': FieldValue.serverTimestamp(),
        'updatedBy': uid,
      });
    } catch (e) {
      throw _mapError(e);
    }
  }

  /// Moves the timetable to Trash (Registrar).
  Future<void> delete(String id) async {
    try {
      await TrashRepository(firestore: _firestore, auth: _auth)
          .moveToTrash(kind: TrashKind.timetable, id: id);
    } on AppFailure {
      rethrow;
    } catch (e) {
      throw _mapError(e);
    }
  }

  AppFailure _mapError(Object e) {
    if (e is FirebaseException && e.code == 'permission-denied') {
      return const UnauthorizedActionFailure(
        'You do not have permission to change timetables.',
      );
    }
    if (e is AppFailure) return e;
    return const UnknownFailure('Something went wrong. Please try again.');
  }
}
