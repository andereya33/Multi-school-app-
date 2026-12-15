import 'package:flutter_test/flutter_test.dart';
import 'package:rcsn_mobile_app/core/school/school_context.dart';
import 'package:rcsn_mobile_app/data/models/school_info.dart';

void main() {
  tearDown(SchoolContext.clear);

  group('ids', () {
    test('accepts plain school ids and database names only', () {
      expect(SchoolContext.isSchoolId('rcsn'), isTrue);
      expect(SchoolContext.isSchoolId('st-mary-2'), isTrue);
      for (final bad in ['', 'A', 'x', 'Rcsn', '-a', 'a b', 'a/b', '../x']) {
        expect(SchoolContext.isSchoolId(bad), isFalse, reason: bad);
      }
      expect(SchoolContext.isSchoolDatabase('school-rcsn'), isTrue);
      for (final bad in ['(default)', 'platform', 'abc', 'School-x', 'a-b-']) {
        expect(SchoolContext.isSchoolDatabase(bad), isFalse, reason: bad);
      }
    });
  });

  group('selected school', () {
    test('is none until one is chosen, which means the legacy default', () {
      expect(SchoolContext.schoolId, isNull);
      expect(SchoolContext.database, isNull);
      expect(SchoolContext.withWorkerHeader({'A': 'b'}), {'A': 'b'});
    });

    test('sends only the school id to the Worker, never a database name', () {
      SchoolContext.select(schoolId: 'rcsn', database: 'school-rcsn');
      expect(SchoolContext.database, 'school-rcsn');
      expect(SchoolContext.withWorkerHeader({'A': 'b'}),
          {'A': 'b', 'X-School-Id': 'rcsn'});
    });

    test('refuses a bad id or database, and the platform database', () {
      expect(() => SchoolContext.select(schoolId: 'Bad', database: 'school-x'),
          throwsArgumentError);
      expect(() => SchoolContext.select(schoolId: 'ok', database: 'platform'),
          throwsArgumentError);
      expect(() => SchoolContext.select(schoolId: 'ok', database: '(default)'),
          throwsArgumentError);
      expect(SchoolContext.schoolId, isNull);
    });

    test('can be cleared', () {
      SchoolContext.select(schoolId: 'rcsn', database: 'school-rcsn');
      SchoolContext.clear();
      expect(SchoolContext.schoolId, isNull);
      expect(SchoolContext.withWorkerHeader(), isEmpty);
    });
  });

  group('SchoolInfo', () {
    Map<String, dynamic> record({String status = 'active'}) =>
        {'name': 'Alpha', 'database': 'school-alpha', 'status': status};

    test('reads a platform record', () {
      final school = SchoolInfo.fromMap('alpha', record())!;
      expect(school.name, 'Alpha');
      expect(school.isUsable, isTrue);
    });

    test('a school awaiting its director can be used; a suspended one cannot', () {
      expect(SchoolInfo.fromMap('alpha', record(status: 'awaiting_director'))!.isUsable,
          isTrue);
      expect(SchoolInfo.fromMap('alpha', record(status: 'suspended'))!.isUsable,
          isFalse);
      expect(SchoolInfo.fromMap('alpha', record(status: 'provisioning'))!.isUsable,
          isFalse);
    });

    test('a missing or malformed record is not a school', () {
      expect(SchoolInfo.fromMap('alpha', null), isNull);
      expect(SchoolInfo.fromMap('alpha', {'name': 'A'}), isNull);
      final odd = SchoolInfo.fromMap(
          'alpha', {'name': 'A', 'database': 'platform', 'status': 'active'})!;
      expect(odd.isUsable, isFalse);
    });
  });
}
