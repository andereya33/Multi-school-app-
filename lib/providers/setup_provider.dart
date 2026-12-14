import 'package:firebase_auth/firebase_auth.dart' show AuthCredential;
import 'package:flutter/foundation.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../data/repositories/setup_repository.dart';

enum SetupStatus {
  /// Asking Firestore whether the school is set up.
  checking,

  /// Not set up yet: the app shows ONLY the Director setup screen.
  needsSetup,

  /// Set up: the normal app.
  ready,

  /// Unknown (offline etc.): show retry, never assume not set up.
  error,
}

/// First-run state, remembered once done so offline students aren't blocked.
class SetupProvider extends ChangeNotifier {
  static const _prefsKey = 'school_setup_complete';

  final SetupRepository _repository;

  SetupProvider({SetupRepository? repository})
      : _repository = repository ?? SetupRepository() {
    check();
  }

  SetupStatus _status = SetupStatus.checking;
  Object? _error;

  SetupStatus get status => _status;
  Object? get error => _error;

  Future<void> check() async {
    _status = SetupStatus.checking;
    _error = null;
    notifyListeners();

    try {
      final prefs = await SharedPreferences.getInstance();
      if (prefs.getBool(_prefsKey) == true) {
        _status = SetupStatus.ready;
      } else {
        final done = await _repository
            .isSetupComplete()
            .timeout(const Duration(seconds: 15));
        if (done) {
          await prefs.setBool(_prefsKey, true);
          _status = SetupStatus.ready;
        } else {
          _status = SetupStatus.needsSetup;
        }
      }
    } catch (e) {
      _error = e;
      _status = SetupStatus.error;
    }
    notifyListeners();
  }

  /// Doesn't flip status; call [markReady] after sign-in.
  Future<void> registerDirector(AuthCredential google) =>
      _repository.registerDirector(google);

  Future<void> markReady() async {
    try {
      final prefs = await SharedPreferences.getInstance();
      await prefs.setBool(_prefsKey, true);
    } catch (_) {}
    _status = SetupStatus.ready;
    _error = null;
    notifyListeners();
  }
}
