import 'dart:async';
import 'dart:io';

import 'package:connectivity_plus/connectivity_plus.dart';
import 'package:firebase_auth/firebase_auth.dart' show User;
import 'package:firebase_core/firebase_core.dart' show FirebaseException;
import 'package:material_ui/material_ui.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:path_provider_platform_interface/path_provider_platform_interface.dart';
import 'package:plugin_platform_interface/plugin_platform_interface.dart';
import 'package:rcsn_mobile_app/core/constants/user_role.dart';
import 'package:rcsn_mobile_app/data/models/staff_account.dart';
import 'package:rcsn_mobile_app/data/models/tutor_account.dart';
import 'package:rcsn_mobile_app/data/repositories/staff_repository.dart';
import 'package:rcsn_mobile_app/data/repositories/tutor_repository.dart';
import 'package:rcsn_mobile_app/data/services/auth_service.dart';
import 'package:rcsn_mobile_app/data/services/local_data_cleaner.dart';
import 'package:rcsn_mobile_app/providers/auth_provider.dart';
import 'package:rcsn_mobile_app/widgets/common/offline_banner.dart';
import 'package:shared_preferences/shared_preferences.dart';

class _FakeUser implements User {
  _FakeUser(this.uid);
  @override
  final String uid;
  @override
  dynamic noSuchMethod(Invocation invocation) => super.noSuchMethod(invocation);
}

class _FakeAuthService implements AuthService {
  final _controller = StreamController<User?>.broadcast();

  @override
  Stream<User?> get authStateChanges => _controller.stream;

  /// An earlier session coming back when the app opens.
  void restore(String uid) => _controller.add(_FakeUser(uid));

  @override
  Future<User> signInWithEmail({
    required String email,
    required String password,
  }) async {
    final user = _FakeUser('bursar1');
    _controller.add(user);
    return user;
  }

  @override
  Future<void> signOut() async => _controller.add(null);

  @override
  dynamic noSuchMethod(Invocation invocation) => super.noSuchMethod(invocation);
}

class _FakeStaffRepository implements StaffRepository {
  final bool offlineNothingSaved;
  final reads = <bool>[];
  _FakeStaffRepository({this.offlineNothingSaved = false});

  @override
  Future<StaffAccount?> getStaffById(String uid,
      {bool cacheFirst = false}) async {
    reads.add(cacheFirst);
    if (offlineNothingSaved) {
      throw FirebaseException(plugin: 'cloud_firestore', code: 'unavailable');
    }
    return StaffAccount(
      id: uid,
      name: 'Bursar',
      email: 'bursar@school.test',
      role: UserRole.bursar,
      status: StaffStatus.active,
    );
  }

  @override
  Stream<StaffAccount?> watchStaffById(String uid) => const Stream.empty();

  @override
  dynamic noSuchMethod(Invocation invocation) => super.noSuchMethod(invocation);
}

class _FakeTutorRepository implements TutorRepository {
  @override
  Stream<TutorAccount?> watchTutorById(String tutorId) =>
      const Stream<TutorAccount?>.empty();

  @override
  dynamic noSuchMethod(Invocation invocation) => super.noSuchMethod(invocation);
}

class _FakePaths extends PathProviderPlatform with MockPlatformInterfaceMixin {
  final String documents;
  final String temp;
  _FakePaths(this.documents, this.temp);

  @override
  Future<String?> getApplicationDocumentsPath() async => documents;

  @override
  Future<String?> getTemporaryPath() async => temp;
}

Future<void> _settle() => pumpEventQueue(times: 50);

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  group('signed-in session on app start', () {
    test('a restored session reads its own record from the saved copy first',
        () async {
      final auth = _FakeAuthService();
      final staff = _FakeStaffRepository();
      final provider = AuthProvider(
        authService: auth,
        staffRepository: staff,
        tutorRepository: _FakeTutorRepository(),
      );
      auth.restore('bursar1');
      await _settle();

      expect(staff.reads, [true]);
      expect(provider.resolvedRole, UserRole.bursar);
      expect(provider.isUsableStaffSession, isTrue);
    });

    test('a fresh sign-in always asks for the live record', () async {
      final staff = _FakeStaffRepository();
      final provider = AuthProvider(
        authService: _FakeAuthService(),
        staffRepository: staff,
        tutorRepository: _FakeTutorRepository(),
      );
      await provider.signIn(
        email: 'bursar@school.test',
        password: 'x',
        door: LoginDoor.staff,
      );
      await _settle();

      expect(staff.reads, [false]);
      expect(provider.resolvedRole, UserRole.bursar);
    });

    test('offline with nothing saved explains itself, not a raw error',
        () async {
      final auth = _FakeAuthService();
      final provider = AuthProvider(
        authService: auth,
        staffRepository: _FakeStaffRepository(offlineNothingSaved: true),
        tutorRepository: _FakeTutorRepository(),
      );
      auth.restore('bursar1');
      await _settle();

      expect(provider.resolvedRole, isNull);
      expect(provider.lastError?.message, contains('offline'));
      expect(provider.lastError?.message, isNot(contains('cloud_firestore')));
    });
  });

  group('sign-out cleanup', () {
    late Directory root;
    late Directory documents;
    late Directory temp;

    setUp(() async {
      root = await Directory.systemTemp.createTemp('school_offline_');
      documents = await Directory('${root.path}/documents').create();
      temp = await Directory('${root.path}/temp').create();
      PathProviderPlatform.instance = _FakePaths(documents.path, temp.path);
      SharedPreferences.setMockInitialValues({});
    });

    tearDown(() => root.delete(recursive: true));

    test('downloaded files go; folders other packages keep stay', () async {
      await File('${documents.path}/notes.pdf').writeAsString('a');
      await File('${temp.path}/result.pdf').writeAsString('b');
      final kept = await Directory('${temp.path}/libCachedImageData').create();
      await File('${kept.path}/image.bin').writeAsString('c');

      await LocalDataCleaner.deleteDownloadedFiles();

      expect(File('${documents.path}/notes.pdf').existsSync(), isFalse);
      expect(File('${temp.path}/result.pdf').existsSync(), isFalse);
      expect(File('${kept.path}/image.bin').existsSync(), isTrue);
    });

    test('signing out removes files and marks saved records to be cleared',
        () async {
      await File('${documents.path}/notes.pdf').writeAsString('a');

      await LocalDataCleaner.afterSignOut();

      expect(File('${documents.path}/notes.pdf').existsSync(), isFalse);
      final prefs = await SharedPreferences.getInstance();
      expect(prefs.getBool('wipe_saved_records_pending'), isTrue);
    });

    test('signing back in as the same person cancels the clearing', () async {
      await LocalDataCleaner.afterSignOut(uid: 'tutor1');
      await LocalDataCleaner.afterSignIn('tutor1');

      final prefs = await SharedPreferences.getInstance();
      expect(prefs.getBool('wipe_saved_records_pending'), isNull);
    });

    test('someone else signing in leaves the clearing in place', () async {
      await LocalDataCleaner.afterSignOut(uid: 'tutor1');
      await LocalDataCleaner.afterSignIn('bursar1');

      final prefs = await SharedPreferences.getInstance();
      expect(prefs.getBool('wipe_saved_records_pending'), isTrue);
    });

    test('changes not sent yet: records are kept, files still go', () async {
      await File('${documents.path}/notes.pdf').writeAsString('a');

      await LocalDataCleaner.afterSignOut(uid: 'tutor1', keepRecords: true);

      expect(File('${documents.path}/notes.pdf').existsSync(), isFalse);
      final prefs = await SharedPreferences.getInstance();
      expect(prefs.getBool('wipe_saved_records_pending'), isNull);
    });

    test('with Firestore not running there is nothing to wait for', () async {
      expect(await LocalDataCleaner.pendingWritesSent(), isTrue);
    });
  });

  group('offline banner', () {
    Widget app(Stream<List<ConnectivityResult>> changes,
            List<ConnectivityResult> start) =>
        MaterialApp(
          home: OfflineBanner(
            changes: changes,
            initial: Future.value(start),
            child: const Scaffold(body: Text('Screen')),
          ),
        );

    testWidgets('hidden online, shown with no connection, hidden again',
        (tester) async {
      final changes = StreamController<List<ConnectivityResult>>();
      await tester.pumpWidget(app(changes.stream, [ConnectivityResult.wifi]));
      await tester.pump();
      expect(find.text('Offline: showing saved data'), findsNothing);

      changes.add([ConnectivityResult.none]);
      // A zero duration lets the stream event arrive before the frame is built.
      await tester.pump(Duration.zero);
      expect(find.text('Offline: showing saved data'), findsOneWidget);
      expect(find.text('Screen'), findsOneWidget);

      changes.add([ConnectivityResult.mobile]);
      await tester.pump(Duration.zero);
      expect(find.text('Offline: showing saved data'), findsNothing);
      await changes.close();
    });

    testWidgets('shown at once when the app opens with no connection',
        (tester) async {
      final changes = StreamController<List<ConnectivityResult>>();
      await tester.pumpWidget(app(changes.stream, [ConnectivityResult.none]));
      await tester.pump();
      expect(find.text('Offline: showing saved data'), findsOneWidget);
      await changes.close();
    });
  });
}
