/// Storage Worker address. Override with --dart-define=STORAGE_URL=...
class StorageConfig {
  StorageConfig._();

  /// Change this if the Worker is renamed or moved.
  static const String _deployed = 'https://multi-school-app.andereya8.workers.dev';

  static const String _fromBuild = String.fromEnvironment('STORAGE_URL');

  // CI passes an empty STORAGE_URL when the repository variable is not set.
  static const String baseUrl = _fromBuild == '' ? _deployed : _fromBuild;
}
