import 'dart:convert';

import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:flutter/foundation.dart';
import 'package:http/http.dart' as http;

import '../../core/constants/storage_config.dart';
import '../../core/errors/app_failure.dart';
import '../models/student_question.dart';
import '../services/connectivity_guard.dart';
import '../../core/school/school_db.dart';
import '../../core/school/school_context.dart';

class QuestionFailure extends AppFailure {
  const QuestionFailure(super.message);
}

/// Student questions. The Worker creates them; rules decide who reads,
/// answers and removes.
class QuestionRepository {
  FirebaseFirestore get _db => SchoolDb.firestore;
  User? get _user => FirebaseAuth.instance.currentUser;
  CollectionReference<Map<String, dynamic>> get _all =>
      _db.collection('student_questions');

  Stream<List<StudentQuestion>> _watch(Query<Map<String, dynamic>> query) =>
      query.snapshots().map((snapshot) => [
            for (final d in snapshot.docs)
              StudentQuestion.fromMap(d.id, d.data()),
          ]..sort((a, b) => b.createdAt.compareTo(a.createdAt)));

  /// The signed-in student's own.
  Stream<List<StudentQuestion>> watchMine(String studentKey) => _watch(_all
      .where('studentKey', isEqualTo: studentKey)
      .where('removed', isEqualTo: false));

  /// A tutor's view of one subject, narrowed to the topics they cover.
  Stream<List<StudentQuestion>> watchForTutor(String subjectId) async* {
    final assignment = await _db
        .collection('tutor_assignments')
        .doc('${_user?.uid}_$subjectId')
        .get();
    final topics = List<String>.from(
        assignment.data()?['topics'] as List<dynamic>? ?? const []);
    var query = _all
        .where('subjectId', isEqualTo: subjectId)
        .where('removed', isEqualTo: false);
    if (topics.isNotEmpty) query = query.where('topic', whereIn: topics);
    yield* _watch(query);
  }

  /// Registrar side and Principal level: the latest, removed ones included.
  Stream<List<StudentQuestion>> watchAll() =>
      _watch(_all.orderBy('createdAt', descending: true).limit(200));

  Future<void> ask(String itemId, String text) async {
    await ConnectivityGuard.requireOnline();
    final http.Response response;
    try {
      response = await http.post(
        Uri.parse('${StorageConfig.baseUrl}/questions'),
        headers: SchoolContext.withWorkerHeader({
          'Authorization': 'Bearer ${await _user?.getIdToken()}',
          'Content-Type': 'application/json',
        }),
        body: jsonEncode({'itemId': itemId, 'text': text}),
      );
    } catch (_) {
      throw const QuestionFailure('Could not reach the school server.');
    }
    if (response.statusCode == 200) return;
    String? message;
    try {
      message = (jsonDecode(response.body) as Map)['error'] as String?;
    } catch (_) {}
    throw QuestionFailure(message ?? 'The question was not sent.');
  }

  Future<void> answer(String id, String text) => _write(() async {
        final uid = _user?.uid;
        final tutor = await _db.collection('tutors').doc(uid).get();
        await _all.doc(id).update({
          'answer': text.trim(),
          'tutorId': uid,
          'tutorName': tutor.data()?['name'],
          'answeredAt': FieldValue.serverTimestamp(),
          'status': 'answered',
        });
      });

  /// Registrar or Principal level: hides it from the student and tutors.
  Future<void> remove(String id) => _write(() => _all.doc(id).update({
        'removed': true,
        'removedBy': _user?.uid,
        'removedAt': FieldValue.serverTimestamp(),
      }));

  /// The asker's photo, for the tutor looking at their question.
  Future<Uint8List?> photo(String id) async {
    try {
      final response = await http.get(
        Uri.parse('${StorageConfig.baseUrl}/questions/$id/photo'),
        headers: SchoolContext.withWorkerHeader(
            {'Authorization': 'Bearer ${await _user?.getIdToken()}'}),
      );
      return response.statusCode == 200 ? response.bodyBytes : null;
    } catch (_) {
      return null;
    }
  }

  Future<void> _write(Future<void> Function() action) async {
    await ConnectivityGuard.requireOnline();
    try {
      await action();
    } on FirebaseException catch (e) {
      throw QuestionFailure(
        e.code == 'permission-denied'
            ? 'You are not allowed to do that.'
            : 'Could not reach the school server. Please try again.',
      );
    }
  }
}
