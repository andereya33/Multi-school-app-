import 'dart:convert';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:http/http.dart' as http;
import '../../core/constants/storage_config.dart';
import '../../core/errors/app_failure.dart';
import '../models/uhpab.dart';
import '../../core/school/school_context.dart';

/// UHPAB results via the Worker (applies the fee block). The student is known
/// by the sign-in token: the Worker takes the number from the account's link
/// and needs a live PIN session, so no number is sent.
class UhpabService {
  final http.Client _client;
  final String _baseUrl;
  final Future<String?> Function() _idToken;

  UhpabService({
    http.Client? client,
    String baseUrl = StorageConfig.baseUrl,
    Future<String?> Function()? idToken,
  })  : _client = client ?? http.Client(),
        _baseUrl = baseUrl,
        _idToken = idToken ?? _currentIdToken;

  static Future<String?> _currentIdToken() async =>
      FirebaseAuth.instance.currentUser?.getIdToken();

  Future<UhpabResults> forStudent() async {
    if (_baseUrl.isEmpty) {
      throw const CourseworkFailure(
        'UHPAB results are not set up in this build.',
      );
    }
    final token = await _idToken();
    if (token == null) {
      throw const UnauthorizedActionFailure('Please sign in again.');
    }
    try {
      final response = await _client
          .post(
            Uri.parse('${_baseUrl.replaceAll(RegExp(r'/+$'), '')}/uhpab'),
            headers: SchoolContext.withWorkerHeader({
              'Content-Type': 'application/json',
              'Authorization': 'Bearer $token',
            }),
            body: jsonEncode({}),
          )
          .timeout(const Duration(seconds: 30));
      final data = jsonDecode(utf8.decode(response.bodyBytes))
          as Map<String, dynamic>;
      if (response.statusCode != 200) {
        throw CourseworkFailure(
          data['error'] as String? ?? 'Could not load your results.',
        );
      }
      return UhpabResults.fromWorker(data);
    } on AppFailure {
      rethrow;
    } catch (_) {
      throw const CourseworkFailure(
        'Could not load your results. Check your connection and try again.',
      );
    }
  }
}
