import '../models/pending_action.dart';
import '../services/verification_gate.dart';
import 'package:cloud_firestore/cloud_firestore.dart';
import '../models/subject.dart';
import '../models/trash_item.dart';
import '../../core/constants/academic_structure.dart';
import '../../core/constants/course_catalogue.dart';
import '../../core/errors/app_failure.dart';
import 'trash_repository.dart';
import '../services/connectivity_guard.dart';
import '../../core/school/school_db.dart';

/// Subject reads and writes; validates year/semester. Permissions are in the
/// rules.
class StructureRepository {
  final FirebaseFirestore _firestore;

  StructureRepository({FirebaseFirestore? firestore})
      : _firestore = firestore ?? SchoolDb.firestore;

  CollectionReference<Map<String, dynamic>> get _subjects =>
      _firestore.collection('subjects');

  /// Throws first if year/semester is invalid.
  Future<Subject> createSubject({
    required String name,
    required ProgramType programType,
    required int year,
    required int semester,
  }) async {
    await ConnectivityGuard.requireOnline();
    final draft = Subject(
      id: '', // assigned by Firestore on write
      name: name,
      programType: programType,
      year: year,
      semester: semester,
      createdAt: DateTime.now(),
    );

    if (!draft.hasValidYearSemester) {
      final track = kTrackDefinitions[programType];
      final validSemesters = track?.semestersPerYear[year];
      throw UnknownFailure(
        'Year $year, Semester $semester is not valid for '
        '${track?.label ?? programType.name}. '
        '${validSemesters != null ? "Year $year has $validSemesters semester(s)." : "There is no Year $year."}',
      );
    }

    await const VerificationGate().hold(
      PendingType.subjectCreate,
      target: programType.name,
      summary: 'Add the subject "$name"',
      payload: () => {
        'name': name,
        'programType': programType.name,
        'year': year,
        'semester': semester,
      },
    );
    final docRef = await _subjects.add(draft.toFirestore());
    final snapshot = await docRef.get();
    return Subject.fromFirestore(snapshot);
  }

  /// Subjects of one track, live.
  Stream<List<Subject>> watchSubjectsForTrack(ProgramType programType) {
    return _subjects
        .where('programType', isEqualTo: programType.name)
        .orderBy('year')
        .orderBy('semester')
        .snapshots()
        .map((snap) => snap.docs.map(Subject.fromFirestore).toList());
  }

  /// Subjects of one track for a year and semester; 0 means any. Filtered
  /// here so no extra index is needed. Sorted by name.
  Future<List<Subject>> subjectsFor(
    ProgramType programType, {
    int year = 0,
    int semester = 0,
  }) async {
    final snap =
        await _subjects.where('programType', isEqualTo: programType.name).get();
    final list = snap.docs
        .map(Subject.fromFirestore)
        .where((s) =>
            (year == 0 || s.year == year) &&
            (semester == 0 || s.semester == semester))
        .toList()
      ..sort((a, b) => a.name.toLowerCase().compareTo(b.name.toLowerCase()));
    return list;
  }

  /// All subjects; prefer the per-track query.
  Stream<List<Subject>> watchAllSubjects() {
    return _subjects.snapshots().map(
          (snap) => snap.docs.map(Subject.fromFirestore).toList(),
        );
  }

  /// Several subjects in as few reads as possible (Firestore allows 30 ids
  /// per query). Subjects that no longer exist are simply missing.
  Future<Map<String, Subject>> getSubjectsByIds(Iterable<String> ids) async {
    final unique = ids.toSet().toList();
    final found = <String, Subject>{};
    for (var i = 0; i < unique.length; i += 30) {
      final chunk = unique.skip(i).take(30).toList();
      final snap = await _subjects
          .where(FieldPath.documentId, whereIn: chunk)
          .get();
      for (final d in snap.docs) {
        found[d.id] = Subject.fromFirestore(d);
      }
    }
    return found;
  }

  Future<Subject?> getSubjectById(String subjectId) async {
    final doc = await _subjects.doc(subjectId).get();
    if (!doc.exists) return null;
    return Subject.fromFirestore(doc);
  }

  /// Adds catalogue units in one write; pass only missing ones.
  Future<void> addStandardSubjects({
    required ProgramType programType,
    required int year,
    required int semester,
    required Map<CourseUnit, String> units,
  }) async {
    await ConnectivityGuard.requireOnline();
    await const VerificationGate().hold(
      PendingType.subjectUnits,
      target: programType.name,
      summary: 'Add subjects: ${units.values.join(', ')}',
      payload: () => {
        'programType': programType.name,
        'year': year,
        'semester': semester,
        'units': {for (final e in units.entries) e.key.code: e.value},
      },
    );
    final batch = _firestore.batch();
    units.forEach((unit, name) {
      batch.set(
        _subjects.doc(standardSubjectId(programType, unit)),
        Subject(
          id: '',
          name: name,
          programType: programType,
          year: year,
          semester: semester,
          createdAt: DateTime.now(),
        ).toFirestore(),
      );
    });
    await batch.commit();
  }

  /// Content and tutor assignments stay with the subject.
  Future<void> renameSubject(String subjectId, String name) async {
    await ConnectivityGuard.requireOnline();
    await const VerificationGate().holdLazy(
      PendingType.subjectRename,
      target: subjectId,
      summary: () async => 'Rename the subject '
          '"${await recordLabel('subjects/$subjectId')}" to "$name"',
      payload: () => {'subjectId': subjectId, 'name': name},
    );
    await _subjects.doc(subjectId).update({'name': name});
  }

  /// Sets topics (max 50), removing dropped ones from assignments. Refuses if a
  /// tutor would lose all topics, which would silently widen access. Files keep
  /// labels.
  Future<void> setTopics(String subjectId, List<String> topics) async {
    await ConnectivityGuard.requireOnline();
    final clean = <String>[];
    for (final t in topics) {
      final topic = t.trim();
      if (topic.isNotEmpty && !clean.contains(topic)) clean.add(topic);
    }

    final subjectRef = _subjects.doc(subjectId);
    final before = await subjectRef.get();
    final old = (before.data()?['topics'] as List?)?.whereType<String>().toList() ??
        const <String>[];

    final assignments = await _firestore
        .collection('tutor_assignments')
        .where('subjectId', isEqualTo: subjectId)
        .get();

    final blocked = <String>[];
    final fixes = <DocumentReference<Map<String, dynamic>>, List<String>>{};
    for (final doc in assignments.docs) {
      final held =
          (doc.data()['topics'] as List?)?.whereType<String>().toList() ??
              const <String>[];
      if (held.isEmpty) continue; // the whole subject: nothing to fix
      if (held.every(clean.contains)) continue; // still all valid
      // Keep topics valid both before and after.
      final keep = [
        for (final t in held)
          if (clean.contains(t) && old.contains(t)) t,
      ];
      if (keep.isEmpty) {
        blocked.add(doc.data()['tutorId'] as String? ?? doc.id);
      } else {
        fixes[doc.reference] = keep;
      }
    }

    if (blocked.isNotEmpty) {
      final names = <String>[];
      for (final id in blocked) {
        final tutor = await _firestore.collection('tutors').doc(id).get();
        names.add(tutor.data()?['name'] as String? ?? id);
      }
      throw UnknownFailure(
        'Not saved. ${names.join(', ')} would be left with no topics. '
        'Change their topics first, then remove this one.',
      );
    }

    await const VerificationGate().holdLazy(
      PendingType.subjectTopics,
      target: subjectId,
      summary: () async => 'Change the topics of '
          '"${await recordLabel('subjects/$subjectId')}"',
      payload: () => {'subjectId': subjectId, 'topics': clean},
    );
    final batch = _firestore.batch()
      ..update(subjectRef, {
        'topics': clean.isEmpty ? FieldValue.delete() : clean,
      });
    fixes.forEach((ref, keep) => batch.update(ref, {'topics': keep}));
    await batch.commit();
  }

  /// Moves the subject to Trash (Registrar). Does not cascade to files or
  /// assignments (needs server code).
  Future<void> deleteSubject(String subjectId) =>
      TrashRepository(firestore: _firestore)
          .moveToTrash(kind: TrashKind.subject, id: subjectId);
}
