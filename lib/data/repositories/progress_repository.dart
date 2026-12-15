import 'package:cloud_firestore/cloud_firestore.dart';

import '../../core/errors/app_failure.dart';
import '../models/topic_progress.dart';
import '../../core/school/school_db.dart';

/// Reads and writes teaching progress (`topic_progress`).
class ProgressRepository {
  final FirebaseFirestore _firestore;

  ProgressRepository({FirebaseFirestore? firestore})
      : _firestore = firestore ?? SchoolDb.firestore;

  CollectionReference<Map<String, dynamic>> get _progress =>
      _firestore.collection('topic_progress');

  Stream<List<TopicProgress>> watchForSubject(String subjectId) => _progress
      .where('subjectId', isEqualTo: subjectId)
      .snapshots()
      .map((s) => s.docs.map(TopicProgress.fromFirestore).toList());

  /// Tutor-only (the rules check the assignment and topic).
  Future<void> setProgress({
    required String tutorId,
    required String subjectId,
    required String? topic,
    required int percent,
  }) async {
    try {
      await _progress.doc(TopicProgress.idFor(subjectId, topic)).set({
        'subjectId': subjectId,
        if (topic != null) 'topic': topic,
        'percent': percent,
        'updatedBy': tutorId,
        'updatedAt': FieldValue.serverTimestamp(),
      });
    } on FirebaseException catch (e) {
      throw UnknownFailure('Could not save progress: ${e.message ?? e.code}');
    }
  }
}
