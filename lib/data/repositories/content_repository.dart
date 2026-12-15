import 'dart:io';
import 'package:cloud_firestore/cloud_firestore.dart';
import '../models/content_item.dart';
import '../services/storage_service.dart';
import '../../core/authorization/tutor_authorization_checker.dart';
import '../../core/constants/content_types.dart';
import '../../core/errors/app_failure.dart';
import '../services/connectivity_guard.dart';
import '../../core/school/school_db.dart';

/// Uploads and archive. NEVER auto-archive older files on
/// upload.
class ContentRepository {
  final FirebaseFirestore _firestore;
  final StorageService _storageService;
  final TutorAuthorizationChecker _authChecker;

  ContentRepository({
    FirebaseFirestore? firestore,
    StorageService? storageService,
    TutorAuthorizationChecker? authChecker,
  })  : _firestore = firestore ?? SchoolDb.firestore,
        _storageService = storageService ?? StorageService(),
        _authChecker = authChecker ?? TutorAuthorizationChecker();

  CollectionReference<Map<String, dynamic>> get _content =>
      _firestore.collection('content_items');

  /// Checks assignment before uploading anything. Always creates a new item.
  Future<ContentItem> uploadContent({
    required String subjectId,
    required String tutorId,
    required String category,
    required File file,
    required String fileName,
    required String fileExtension,
    required int fileSizeBytes,
    String? description,

    /// Topic; topic-limited tutors must give one.
    String? topic,
    void Function(double progress)? onProgress,
  }) async {
    await ConnectivityGuard.requireOnline();
    final cleanName = cleanCategory(category);
    if (cleanName == null) {
      throw const UnknownFailure(
        'The category must be $kCategoryMinLength to $kCategoryMaxLength '
        'characters.',
      );
    }
    final isAssigned = await _authChecker.isTutorAssignedToSubject(
      tutorId: tutorId,
      subjectId: subjectId,
    );
    if (!isAssigned) {
      throw const NotAssignedFailure();
    }

    _storageService.validateBeforeUpload(
      fileSizeBytes: fileSizeBytes,
      fileExtension: fileExtension,
    );

    // No slashes; Worker caps names at 200 (keeps the extension).
    var objectName =
        '${DateTime.now().millisecondsSinceEpoch}_${fileName.replaceAll(RegExp(r'[/\\\x00-\x1f]'), '_')}';
    if (objectName.length > 180) {
      objectName = objectName.substring(objectName.length - 180);
    }
    final storagePath = 'subjects/$subjectId/content/$objectName';

    final downloadUrl = await _storageService.uploadFile(
      file: file,
      storagePath: storagePath,
      onProgress: onProgress,
    );

    final actualSize = await file.length();

    final draft = ContentItem(
      id: '',
      subjectId: subjectId,
      category: cleanName,
      uploadedByTutorId: tutorId,
      fileName: fileName,
      fileUrl: downloadUrl,
      storagePath: storagePath,
      fileExtension: fileExtension,
      fileSizeBytes: actualSize,
      isArchived: false, // every new upload starts unarchived — no exceptions
      description: description,
      uploadedAt: DateTime.now(),
      topic: topic,
    );

    final DocumentReference<Map<String, dynamic>> docRef;
    try {
      docRef = await _content.add(draft.toFirestore());
    } catch (_) {
      // No record will ever point at the stored file: remove it, best effort.
      try {
        await _storageService.deleteFile(storagePath);
      } catch (_) {}
      rethrow;
    }
    final snapshot = await docRef.get();
    return ContentItem.fromFirestore(snapshot);
  }

  /// Non-archived files, newest first.
  Stream<List<ContentItem>> watchMainList(String subjectId) {
    return _content
        .where('subjectId', isEqualTo: subjectId)
        .where('isArchived', isEqualTo: false)
        .orderBy('uploadedAt', descending: true)
        .snapshots()
        .map((snap) => snap.docs.map(ContentItem.fromFirestore).toList());
  }

  /// Archived files.
  Stream<List<ContentItem>> watchArchive(String subjectId) {
    return _content
        .where('subjectId', isEqualTo: subjectId)
        .where('isArchived', isEqualTo: true)
        .orderBy('uploadedAt', descending: true)
        .snapshots()
        .map((snap) => snap.docs.map(ContentItem.fromFirestore).toList());
  }

  /// Manual archive, the only way isArchived becomes true.
  Future<void> archiveItem(String contentItemId) async {
    await ConnectivityGuard.requireOnline();
    await _content.doc(contentItemId).update({'isArchived': true});
  }

  /// Return to the main list.
  Future<void> unarchiveItem(String contentItemId) async {
    await ConnectivityGuard.requireOnline();
    await _content.doc(contentItemId).update({'isArchived': false});
  }

  Future<void> updateDescription({
    required String contentItemId,
    required String description,
  }) async {
    await ConnectivityGuard.requireOnline();
    await _content.doc(contentItemId).update({'description': description});
  }

  /// A tutor relabels their own file. Same 2 to 60 character rule as upload.
  Future<void> updateCategory({
    required String contentItemId,
    required String category,
  }) async {
    await ConnectivityGuard.requireOnline();
    final clean = cleanCategory(category);
    if (clean == null) {
      throw const UnknownFailure(
        'The category must be $kCategoryMinLength to $kCategoryMaxLength '
        'characters.',
      );
    }
    await _content.doc(contentItemId).update({'category': clean});
  }

  /// Permanently removes record and stored file.
  Future<void> deleteItem({
    required String contentItemId,
    required String storagePath,
  }) async {
    await ConnectivityGuard.requireOnline();
    // The Worker checks ownership against the record, so the file goes first.
    // Removing a missing file counts as done, so a repeat finishes the job.
    await _storageService.deleteFile(storagePath);
    try {
      await _content.doc(contentItemId).delete();
    } on FirebaseException {
      throw const UnknownFailure(
        'The file was removed but its entry is still listed. Tap Delete '
        'again to finish.',
      );
    }
  }

  /// Categories this tutor has used before, most recent first, no repeats
  /// (ignoring case). Offered next to the suggested ones when uploading.
  Future<List<String>> categoriesUsedBy(String tutorId) async {
    final snap =
        await _content.where('uploadedByTutorId', isEqualTo: tutorId).get();
    final docs = snap.docs.toList()
      ..sort((a, b) {
        final ta = a.data()['uploadedAt'];
        final tb = b.data()['uploadedAt'];
        if (ta is! Timestamp || tb is! Timestamp) return 0;
        return tb.compareTo(ta);
      });
    final seen = <String>{};
    final out = <String>[];
    for (final d in docs) {
      final c = (d.data()['category'] as String?)?.trim();
      if (c == null || c.isEmpty) continue;
      if (seen.add(c.toLowerCase())) out.add(c);
    }
    return out;
  }
}
