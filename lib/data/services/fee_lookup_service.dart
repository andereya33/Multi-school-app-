import 'dart:convert';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:http/http.dart' as http;
import '../../core/constants/storage_config.dart';
import '../../core/errors/app_failure.dart';
import '../models/fee_view.dart';
import '../models/student_fee.dart';
import '../../core/school/school_context.dart';

/// Fees via the Worker; nothing is stored.
class FeeLookupService {
  final http.Client _client;
  final String _baseUrl;
  final Future<String?> Function() _idToken;

  FeeLookupService({
    http.Client? client,
    String baseUrl = StorageConfig.baseUrl,
    Future<String?> Function()? idToken,
  })  : _client = client ?? http.Client(),
        _baseUrl = baseUrl,
        _idToken = idToken ?? _currentIdToken;

  static Future<String?> _currentIdToken() async =>
      FirebaseAuth.instance.currentUser?.getIdToken();

  /// A signed-in student sends the sign-in token and the payment code. The
  /// Worker takes the student number from the account's link.
  Future<List<FeeView>> forStudent(String code) async {
    final token = await _idToken();
    if (token == null) {
      throw const UnauthorizedActionFailure('Please sign in again.');
    }
    return _ask({'code': StudentFee.normalizeNumber(code)}, token: token);
  }

  /// Parents and guardians with no account: no token is sent.
  Future<List<FeeView>> withAnswers(
    String code,
    String guardian,
    Map<FeeQuestion, String> answers,
  ) =>
      _ask({
        'code': StudentFee.normalizeNumber(code),
        'guardian': guardian.trim(),
        'answers': {
          for (final entry in answers.entries)
            entry.key.name: entry.value.trim(),
        },
      });

  Future<List<FeeView>> _ask(Map<String, Object> body, {String? token}) async {
    if (_baseUrl.isEmpty) {
      throw const FeeFailure('Fee lookup is not set up in this build.');
    }
    try {
      final response = await _client
          .post(
            Uri.parse('${_baseUrl.replaceAll(RegExp(r'/+$'), '')}/fees'),
            headers: SchoolContext.withWorkerHeader({
              'Content-Type': 'application/json',
              if (token != null) 'Authorization': 'Bearer $token',
            }),
            body: jsonEncode(body),
          )
          .timeout(const Duration(seconds: 30));
      final data = jsonDecode(utf8.decode(response.bodyBytes))
          as Map<String, dynamic>;
      if (response.statusCode != 200) {
        throw FeeFailure(
          data['error'] as String? ?? 'Could not load the fees. Try again.',
        );
      }
      return [
        for (final record in data['records'] as List)
          FeeView.fromJson(record as Map<String, dynamic>),
      ];
    } on AppFailure {
      rethrow;
    } catch (_) {
      throw const FeeFailure(
        'Could not load the fees. Check your connection and try again.',
      );
    }
  }
}
