import 'dart:convert';
import 'dart:io';

import 'package:firebase_auth/firebase_auth.dart';
import 'package:http/http.dart' as http;

import '../../core/constants/storage_config.dart';
import '../../core/errors/app_failure.dart';
import '../../core/school/school_context.dart';

class NotificationRecipient {
  final String uid;
  final String name;
  final String role;

  const NotificationRecipient({
    required this.uid,
    required this.name,
    required this.role,
  });

  factory NotificationRecipient.fromJson(Map<String, dynamic> json) =>
      NotificationRecipient(
        uid: json['uid'] as String,
        name: json['name'] as String,
        role: json['role'] as String,
      );
}

/// Authenticated client for the Worker's staff/tutor notification endpoints.
class NotificationApi {
  final http.Client _client;
  final FirebaseAuth _auth;
  final String _baseUrl;

  NotificationApi({
    http.Client? client,
    FirebaseAuth? auth,
    String baseUrl = StorageConfig.baseUrl,
  })  : _client = client ?? http.Client(),
        _auth = auth ?? FirebaseAuth.instance,
        _baseUrl = baseUrl;

  void close() => _client.close();

  Future<List<NotificationRecipient>> recipients() async {
    final response = await _client.get(
      _uri('/notifications/recipients'),
      headers: await _headers(),
    );
    final data = _decode(response);
    return [
      for (final recipient in data['recipients'] as List)
        NotificationRecipient.fromJson(recipient as Map<String, dynamic>),
    ];
  }

  Future<void> registerDevice(String token) async {
    final platform = switch (Platform.operatingSystem) {
      'android' => 'android',
      'ios' => 'ios',
      'macos' => 'macos',
      _ => throw const UnknownFailure('Push notifications are unavailable.'),
    };
    await _post('/notifications/devices', {
      'token': token,
      'platform': platform,
    });
  }

  Future<void> unregisterDevice(String token) async {
    final response = await _client.delete(
      _uri('/notifications/devices'),
      headers: {
        ...await _headers(),
        'Content-Type': 'application/json',
      },
      body: jsonEncode({'token': token}),
    );
    _decode(response);
  }

  Future<String> send({
    required String requestId,
    required String toUid,
    required String title,
    required String body,
    required bool sensitive,
  }) async {
    final data = await _post('/notifications', {
      'requestId': requestId,
      'toUid': toUid,
      'title': title,
      'body': body,
      'sensitive': sensitive,
    });
    return data['id'] as String;
  }

  /// Tells the other Directors about a key event. [proposalId] names the
  /// record it happened to: a termination or leader replacement proposal, or
  /// the other Director for a handover or removal. The Worker checks it.
  Future<void> directorEvent({
    required String event,
    required String proposalId,
  }) async {
    await _post('/notifications/director-events', {
      'event': event,
      'proposalId': proposalId,
    });
  }

  /// Announces a request, a decision or a staff application.
  Future<void> approvalEvent(String event, String id) async {
    await _post('/notifications/approval-events', {'event': event, 'id': id});
  }

  Uri _uri(String path) {
    if (_baseUrl.isEmpty) {
      throw const UnknownFailure('Notifications are not configured in this build.');
    }
    final base = Uri.parse(_baseUrl);
    return base.replace(
      pathSegments: [
        ...base.pathSegments.where((segment) => segment.isNotEmpty),
        ...path.split('/').where((segment) => segment.isNotEmpty),
      ],
    );
  }

  Future<Map<String, String>> _headers() async {
    final user = _auth.currentUser;
    if (user == null) throw const UnauthorizedActionFailure('Please sign in again.');
    final token = await user.getIdToken();
    if (token == null) throw const UnauthorizedActionFailure('Please sign in again.');
    return SchoolContext.withWorkerHeader({'Authorization': 'Bearer $token'});
  }

  Future<Map<String, dynamic>> _post(String path, Map<String, Object> body) async {
    final response = await _client.post(
      _uri(path),
      headers: {
        ...await _headers(),
        'Content-Type': 'application/json',
      },
      body: jsonEncode(body),
    );
    return _decode(response);
  }

  Map<String, dynamic> _decode(http.Response response) {
    Map<String, dynamic> data;
    try {
      data = jsonDecode(utf8.decode(response.bodyBytes)) as Map<String, dynamic>;
    } catch (_) {
      throw const UnknownFailure('The notification service returned an invalid response.');
    }
    if (response.statusCode < 200 || response.statusCode >= 300) {
      throw UnknownFailure(data['error'] as String? ?? 'Could not complete the notification request.');
    }
    return data;
  }
}
