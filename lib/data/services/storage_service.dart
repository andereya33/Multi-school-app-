import 'dart:convert';
import 'dart:io';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:http/http.dart' as http;
import '../../core/constants/storage_config.dart';
import '../../core/constants/upload_rules.dart';
import '../../core/errors/app_failure.dart';
import '../../core/utils/safe_file_name.dart';
import '../../core/school/school_context.dart';

/// Storage Worker client (R2). The Worker enforces access; app checks only fail
/// early.
class StorageService {
  final http.Client _client;
  final FirebaseAuth? _auth;
  final String _baseUrl;

  StorageService({
    http.Client? client,
    FirebaseAuth? auth,
    String baseUrl = StorageConfig.baseUrl,
  })  : _client = client ?? http.Client(),
        _auth = auth,
        _baseUrl = baseUrl;

  /// Check type and size before any network call; throws a typed failure.
  void validateBeforeUpload({
    required int fileSizeBytes,
    required String fileExtension,
  }) {
    if (!UploadRules.isExtensionAllowed(fileExtension)) {
      throw const UnsupportedFileTypeFailure();
    }
    if (!UploadRules.isWithinSizeLimit(fileSizeBytes)) {
      throw const FileTooLargeFailure();
    }
  }

  /// Upload with progress; returns the file URL.
  Future<String> uploadFile({
    required File file,
    required String storagePath,
    void Function(double progress)? onProgress,
  }) async {
    final uri = _uriFor(storagePath);
    try {
      final total = await file.length();
      final headers = await _headers();

      var sent = 0;
      final body = file.openRead().map((chunk) {
        sent += chunk.length;
        if (total > 0) onProgress?.call(sent / total);
        return chunk;
      });
      final request = _FileUpload(uri, body)
        ..contentLength = total
        ..headers.addAll(headers);

      final response = await http.Response.fromStream(
        await _client.send(request),
      );
      if (response.statusCode != 201) {
        throw UploadFailedFailure(_errorFrom(response));
      }
      return uri.toString();
    } on AppFailure {
      rethrow;
    } catch (e) {
      throw const UploadFailedFailure(
        'Upload failed. Check your connection and try again.',
      );
    }
  }

  /// Permanent delete; already gone counts as success.
  Future<void> deleteFile(String storagePath) async {
    final uri = _uriFor(storagePath);
    try {
      final response = await _client.delete(uri, headers: await _headers());
      if (response.statusCode != 204) {
        throw UploadFailedFailure(_errorFrom(response));
      }
    } on AppFailure {
      rethrow;
    } catch (e) {
      throw const UploadFailedFailure(
        'Could not delete the file. Check your connection and try again.',
      );
    }
  }

  /// Where [storagePath] is served. Throws if storage is not set up.
  Uri urlFor(String storagePath) => _uriFor(storagePath);

  /// The sign-in header, or nothing for the public.
  Future<Map<String, String>> optionalHeaders() async {
    final token =
        await (_auth ?? FirebaseAuth.instance).currentUser?.getIdToken();
    return SchoolContext.withWorkerHeader(
        token == null ? <String, String>{} : {'Authorization': 'Bearer $token'});
  }

  /// Download. Staff, tutors and students all send their sign-in token; a
  /// student's number comes from the account's link on the Worker.
  Future<File> downloadForOffline({
    required String storagePath,
    required String localPath,
    bool public = false,
  }) async {
    final uri = _uriFor(storagePath);
    // Windows rejects some characters Android allows in a file name.
    final target = safeLocalPath(localPath);
    // Write to a temporary file so a broken download never replaces a good one.
    final partial = File('$target.part');
    try {
      final request = http.Request('GET', uri)
        ..headers.addAll(public
            ? await optionalHeaders()
            : await _headers());
      final streamed = await _client.send(request);
      if (streamed.statusCode != 200) {
        throw DownloadFailedFailure(
          _errorFrom(await http.Response.fromStream(streamed)),
        );
      }
      await streamed.stream.pipe(partial.openWrite());
      return await partial.rename(target);
    } on AppFailure {
      rethrow;
    } catch (e) {
      if (await partial.exists()) await partial.delete();
      throw const DownloadFailedFailure(
        'Download failed. Check your connection and try again.',
      );
    }
  }

  Uri _uriFor(String storagePath) {
    if (_baseUrl.isEmpty) {
      throw const UploadFailedFailure(
        'File storage is not set up in this build.',
      );
    }
    final base = Uri.parse(_baseUrl);
    return base.replace(pathSegments: [
      ...base.pathSegments.where((s) => s.isNotEmpty),
      'files',
      ...storagePath.split('/'),
    ]);
  }

  Future<Map<String, String>> _headers() async {
    final token =
        await (_auth ?? FirebaseAuth.instance).currentUser?.getIdToken();
    if (token == null) {
      throw const UnauthorizedActionFailure('Please sign in again.');
    }
    return SchoolContext.withWorkerHeader({'Authorization': 'Bearer $token'});
  }

  String? _errorFrom(http.Response response) {
    try {
      return (jsonDecode(response.body) as Map<String, dynamic>)['error']
          as String?;
    } catch (_) {
      return null;
    }
  }
}

/// A PUT whose body is streamed from disk, read only as fast as it is sent.
class _FileUpload extends http.BaseRequest {
  final Stream<List<int>> _body;

  _FileUpload(Uri url, this._body) : super('PUT', url);

  @override
  http.ByteStream finalize() {
    super.finalize();
    return http.ByteStream(_body);
  }
}
