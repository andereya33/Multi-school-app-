import '../models/student_claim_request.dart';
import 'dart:convert';

import 'package:firebase_auth/firebase_auth.dart';
import 'package:http/http.dart' as http;

import '../../core/constants/storage_config.dart';
import '../../core/errors/app_failure.dart';
import '../../core/school/school_context.dart';

/// The Worker refused or could not do a student-account request. [status] is
/// the HTTP status: 401 a wrong PIN, 403 details that do not match, 409 a
/// number already linked, 429 too many tries. [status] is 0 when the server
/// could not be reached.
class StudentAccountFailure extends AppFailure {
  final int status;
  const StudentAccountFailure(super.message, this.status);

  bool get isOffline => status == 0;
}

class StudentAccountStatus {
  final bool linked;
  final bool pinSet;
  final bool locked;

  /// Claimed, waiting for the Registrar.
  final bool pending;
  final String? rejectionReason;
  const StudentAccountStatus({
    required this.linked,
    required this.pinSet,
    required this.locked,
    this.pending = false,
    this.rejectionReason,
  });
}

typedef PendingClaim = ({String uid, String name, String studentNumber});

/// What the confirm screen shows, with the ticket that proves the details
/// matched. The ticket lasts 10 minutes and is bound to this account.
class ClaimPreview {
  final String name;
  final String studentNumber;
  final String programType;
  final String status;
  final String ticket;
  const ClaimPreview({
    required this.name,
    required this.studentNumber,
    required this.programType,
    required this.status,
    required this.ticket,
  });
}

/// Client for the Worker's /student endpoints. The PIN is only ever sent to
/// the Worker; nothing here stores it.
class StudentAccountApi {
  final http.Client _client;
  final Future<String?> Function() _idToken;
  final String _baseUrl;

  StudentAccountApi({
    http.Client? client,
    Future<String?> Function()? idToken,
    String baseUrl = StorageConfig.baseUrl,
  }) : _client = client ?? http.Client(),
       _idToken = idToken ?? _currentIdToken,
       _baseUrl = baseUrl;

  static Future<String?> _currentIdToken() async =>
      FirebaseAuth.instance.currentUser?.getIdToken();

  void close() => _client.close();

  Future<StudentAccountStatus> status() async {
    final data = await _send('GET', '/student/status');
    return StudentAccountStatus(
      linked: data['linked'] == true,
      pinSet: data['pinSet'] == true,
      locked: data['locked'] == true,
      pending: data['pending'] == true,
      rejectionReason: data['rejectionReason'] as String?,
    );
  }

  /// Checks the number, names and date of birth together. A mismatch is one
  /// generic 403 that never says which part was wrong. [dateOfBirth] is
  /// YYYY-MM-DD.
  Future<ClaimPreview> claim({
    required String studentNumber,
    required String fullNames,
    required String dateOfBirth,
  }) async {
    final data = await _send(
      'POST',
      '/student/claim',
      body: {
        'studentNumber': studentNumber,
        'fullNames': fullNames,
        'dateOfBirth': dateOfBirth,
      },
    );
    final student = (data['student'] as Map).cast<String, dynamic>();
    return ClaimPreview(
      name: (student['name'] as String?) ?? '',
      studentNumber: (student['studentNumber'] as String?) ?? '',
      programType: (student['programType'] as String?) ?? '',
      status: (student['status'] as String?) ?? '',
      ticket: data['ticket'] as String,
    );
  }

  /// The details did not match: asks the Registrar to check them. The
  /// Registrar decides after confirming the student's identity outside the app.
  Future<void> requestVerification({
    required String studentNumber,
    required String fullNames,
    required String dateOfBirth,
  }) async {
    await _send(
      'POST',
      '/student/claim/request',
      body: {
        'studentNumber': studentNumber,
        'fullNames': fullNames,
        'dateOfBirth': dateOfBirth,
      },
    );
  }

  /// This account's own request: waiting, rejected (with the reason) or none.
  Future<ClaimRequestState> requestState() async {
    final data = await _send('GET', '/student/claim/request');
    return ClaimRequestState(
      data['status'] as String? ?? 'none',
      data['reason'] as String? ?? '',
    );
  }

  /// Registrar or Principal level: requests waiting for a decision.
  Future<List<StudentClaimRequest>> waitingRequests() async {
    final data = await _send('GET', '/student/claim/requests');
    return [
      for (final row in data['requests'] as List)
        StudentClaimRequest.fromJson((row as Map).cast<String, dynamic>()),
    ];
  }

  /// Registrar or Principal level: approve (links the account) or reject.
  Future<void> decideRequest({
    required String id,
    required bool approve,
    String reason = '',
  }) async {
    await _send(
      'POST',
      '/student/claim/requests/decide',
      body: {
        'uid': id,
        'decision': approve ? 'approve' : 'reject',
        if (!approve) 'reason': reason,
      },
    );
  }

  /// Ties the number to this account. Cancel is simply not calling this.
  Future<void> acceptClaim(String ticket) async {
    await _send('POST', '/student/claim/accept', body: {'ticket': ticket});
  }

  /// Sets the PIN once linked. Changing an existing PIN needs a sign-in
  /// within the last 5 minutes (403 otherwise).
  Future<void> setPin(String pin) async {
    await _send('POST', '/student/pin', body: {'pin': pin});
  }

  /// A wrong PIN is 401; five wrong ones lock the account for 15 minutes
  /// (429). On success the Worker sets the `pinUntil` sign-in claim.
  Future<void> verifyPin(String pin) async {
    await _send('POST', '/student/pin/verify', body: {'pin': pin});
  }

  /// Clears the PIN session on the server, so the next sign-in asks for the
  /// PIN again. Call as the student signs out.
  Future<void> endSession() async {
    await _send('POST', '/student/signout');
  }

  /// Forgotten PIN: all five details must match. A match removes the PIN.
  Future<void> resetPin({
    required String studentNumber,
    required String fullNames,
    required String dateOfBirth,
    required int setNumber,
    required String guardian,
  }) async {
    await _send('POST', '/student/pin/reset', body: {
      'studentNumber': studentNumber,
      'fullNames': fullNames,
      'dateOfBirth': dateOfBirth,
      'setNumber': setNumber,
      'guardian': guardian,
    });
  }

  /// The signed-in student's notices, newest first.
  Future<List<Map<String, dynamic>>> studentNotices() async {
    final data = await _send('GET', '/student/notices');
    return (data['notices'] as List).cast<Map<String, dynamic>>();
  }

  /// Director or Principal. Empty lists mean every student.
  Future<void> sendStudentNotice({
    required String requestId,
    required String title,
    required String body,
    required List<String> programmes,
    required List<int> years,
  }) async {
    await _send('POST', '/student/notices', body: {
      'requestId': requestId,
      'title': title,
      'body': body,
      'programmes': programmes,
      'years': years,
    });
  }

  /// Accounts waiting to be verified. Registrar or Principal level.
  Future<List<PendingClaim>> pendingClaims() async {
    final data = await _send('GET', '/student/claims');
    return [
      for (final c in data['claims'] as List)
        (
          uid: c['uid'] as String,
          name: (c['name'] as String?) ?? '',
          studentNumber: (c['studentNumber'] as String?) ?? '',
        ),
    ];
  }

  Future<void> decideClaim(String uid, {required bool approve, String reason = ''}) async {
    await _send('POST', '/student/claims/decide',
        body: {'uid': uid, 'approve': approve, 'reason': reason});
  }

  /// Registrar or Principal level.
  Future<void> unlink(String studentNumber) async {
    await _send('POST', '/student/unlink',
        body: {'studentNumber': studentNumber});
  }

  /// Registrar or Principal level.
  Future<void> relink(String studentNumber, String newStudentNumber) async {
    await _send('POST', '/student/relink', body: {
      'studentNumber': studentNumber,
      'newStudentNumber': newStudentNumber,
    });
  }

  /// Asked before an account exists, so no token is sent.
  Future<void> checkKind({required String deviceId, required String kind}) async {
    await _send('POST', '/account/kind/check',
        body: {'deviceId': deviceId, 'kind': kind}, signedIn: false);
  }

  Future<void> recordKind({required String deviceId, required String kind}) async {
    await _send('POST', '/account/kind',
        body: {'deviceId': deviceId, 'kind': kind});
  }

  Future<void> resetDevice(String deviceCode) async {
    await _send('POST', '/account/kind/reset',
        body: {'deviceCode': deviceCode});
  }

  Uri _uri(String path) {
    if (_baseUrl.isEmpty) {
      throw const StudentAccountFailure(
        'Student sign-in is not configured in this build.',
        0,
      );
    }
    final base = Uri.parse(_baseUrl);
    return base.replace(
      pathSegments: [
        ...base.pathSegments.where((s) => s.isNotEmpty),
        ...path.split('/').where((s) => s.isNotEmpty),
      ],
    );
  }

  Future<Map<String, dynamic>> _send(
    String method,
    String path, {
    Map<String, Object>? body,
    bool signedIn = true,
  }) async {
    final token = signedIn ? await _idToken() : null;
    if (signedIn && token == null) {
      throw const StudentAccountFailure('Please sign in again.', 401);
    }
    final request = http.Request(method, _uri(path))
      ..headers.addAll(SchoolContext.withWorkerHeader({
        'Content-Type': 'application/json',
        if (token != null) 'Authorization': 'Bearer $token',
      }))
      ..body = method == 'POST' ? jsonEncode(body ?? <String, Object>{}) : '';
    http.Response response;
    try {
      response = await http.Response.fromStream(await _client.send(request));
    } catch (_) {
      throw const StudentAccountFailure(
        'Could not reach the school server. Check your internet.',
        0,
      );
    }
    Map<String, dynamic> data;
    try {
      data =
          jsonDecode(utf8.decode(response.bodyBytes)) as Map<String, dynamic>;
    } catch (_) {
      data = const {};
      if (response.statusCode >= 200 && response.statusCode < 300) {
        throw StudentAccountFailure(
          'The school server returned an invalid response.',
          response.statusCode,
        );
      }
    }
    if (response.statusCode < 200 || response.statusCode >= 300) {
      throw StudentAccountFailure(
        data['error'] as String? ?? 'Could not complete the request.',
        response.statusCode,
      );
    }
    return data;
  }
}
