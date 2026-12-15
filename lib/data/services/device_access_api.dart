import 'dart:convert';

import 'package:firebase_auth/firebase_auth.dart';
import 'package:http/http.dart' as http;

import '../../core/constants/storage_config.dart';
import '../../core/errors/app_failure.dart';
import 'device_identity.dart';
import '../../core/school/school_context.dart';

/// The Worker refused or could not do a device or access-code request.
/// [status] is the HTTP status: 403 means a wrong or missing code, 429 a lockout.
class DeviceAccessFailure extends AppFailure {
  final int status;
  const DeviceAccessFailure(super.message, this.status);
}

class RegisterResult {
  /// Set when a code was used up: the replacement, to be shown and saved.
  final String? newCode;
  const RegisterResult({this.newCode});
}

class AccessCodeStatus {
  final bool exists;
  final bool confirmed;
  const AccessCodeStatus({required this.exists, required this.confirmed});
}

class RememberedDevice {
  final String id;
  final String name;
  final String platform;
  final DateTime? createdAt;
  final DateTime? lastSeenAt;
  final bool current;

  const RememberedDevice({
    required this.id,
    required this.name,
    required this.platform,
    required this.createdAt,
    required this.lastSeenAt,
    required this.current,
  });

  factory RememberedDevice.fromJson(Map<String, dynamic> json) =>
      RememberedDevice(
        id: json['id'] as String,
        name: (json['name'] as String?) ?? 'Device',
        platform: (json['platform'] as String?) ?? '',
        createdAt: DateTime.tryParse((json['createdAt'] as String?) ?? ''),
        lastSeenAt: DateTime.tryParse((json['lastSeenAt'] as String?) ?? ''),
        current: json['current'] == true,
      );
}

/// Client for the Worker's staff device and access-code endpoints.
class DeviceAccessApi {
  final http.Client _client;
  final FirebaseAuth _auth;
  final String _baseUrl;

  DeviceAccessApi({
    http.Client? client,
    FirebaseAuth? auth,
    String baseUrl = StorageConfig.baseUrl,
  })  : _client = client ?? http.Client(),
        _auth = auth ?? FirebaseAuth.instance,
        _baseUrl = baseUrl;

  void close() => _client.close();

  /// Is this device remembered for anyone? Needs no sign-in.
  Future<bool> isRecognised() async {
    final data = await _send('POST', '/device/status',
        body: {'deviceId': await DeviceIdentity.id()}, signedIn: false);
    return data['recognised'] == true;
  }

  /// Remembers this device. When registration is closed [code] is needed;
  /// a wrong or missing one fails with status 403, a lockout with 429.
  Future<RegisterResult> registerDevice({String? code}) async {
    final data = await _send('POST', '/device/register', body: {
      'deviceId': await DeviceIdentity.id(),
      'platform': DeviceIdentity.platform(),
      'name': DeviceIdentity.label(),
      if (code != null) 'code': code,
    });
    return RegisterResult(newCode: data['newCode'] as String?);
  }

  Future<AccessCodeStatus> codeStatus() async {
    final data = await _send('GET', '/access-code');
    return AccessCodeStatus(
      exists: data['exists'] == true,
      confirmed: data['confirmed'] == true,
    );
  }

  /// The first code, or a replacement. Changing a confirmed code needs the
  /// password or Google to have been entered a moment ago (see
  /// [refreshSignIn]). The code is shown once; the server keeps only a hash.
  Future<String> createCode() async {
    final data = await _send('POST', '/access-code');
    return data['code'] as String;
  }

  Future<void> confirmCode() async {
    await _send('POST', '/access-code/confirm');
  }

  /// Principal, Deputy or Leading Director: a new code for [uid], to hand over.
  /// The person's old code stops working at once. Who may do this for whom is
  /// decided by the Worker (403 if not allowed).
  Future<String> issueCodeFor(String uid) async {
    final data = await _send('POST', '/access-code/issue', body: {'uid': uid});
    return data['code'] as String;
  }

  /// Removes the code and devices of a suspended or terminated account.
  /// The Worker refuses an active one (409).
  Future<void> cancelAccessFor(String uid) async {
    await _send('POST', '/access-code/cancel', body: {'uid': uid});
  }

  Future<List<RememberedDevice>> devices() async {
    final data = await _send('GET', '/devices');
    return [
      for (final d in data['devices'] as List)
        RememberedDevice.fromJson(d as Map<String, dynamic>),
    ];
  }

  Future<void> removeDevice(String id) async {
    await _send('DELETE', '/device/${Uri.encodeComponent(id)}');
  }

  /// Forces a fresh sign-in token, so the server sees the password or Google
  /// check that was just made.
  Future<void> refreshSignIn() async {
    await _auth.currentUser?.getIdToken(true);
  }

  Uri _uri(String path) {
    if (_baseUrl.isEmpty) {
      throw const UnknownFailure('Device access is not configured in this build.');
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
    final headers = SchoolContext.withWorkerHeader(
        <String, String>{'Content-Type': 'application/json'});
    if (signedIn) {
      final user = _auth.currentUser;
      final token = user == null ? null : await user.getIdToken();
      if (token == null) {
        throw const UnauthorizedActionFailure('Please sign in again.');
      }
      headers['Authorization'] = 'Bearer $token';
      if (path == '/devices') headers['X-Device-Id'] = await DeviceIdentity.id();
    }
    final request = http.Request(method, _uri(path))
      ..headers.addAll(headers)
      ..body = method == 'POST' ? jsonEncode(body ?? <String, Object>{}) : '';
    http.Response response;
    try {
      response = await http.Response.fromStream(await _client.send(request));
    } catch (_) {
      throw const UnknownFailure('Could not reach the school server. Check your internet.');
    }
    if (response.statusCode == 204) return {};
    Map<String, dynamic> data;
    try {
      data = jsonDecode(utf8.decode(response.bodyBytes)) as Map<String, dynamic>;
    } catch (_) {
      throw DeviceAccessFailure(
          'The school server returned an invalid response.', response.statusCode);
    }
    if (response.statusCode < 200 || response.statusCode >= 300) {
      throw DeviceAccessFailure(
        data['error'] as String? ?? 'Could not complete the request.',
        response.statusCode,
      );
    }
    return data;
  }
}
