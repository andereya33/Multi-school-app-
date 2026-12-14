import 'package:flutter_test/flutter_test.dart';
import 'package:rcsn_mobile_app/data/models/school_bio.dart';
import 'package:rcsn_mobile_app/data/repositories/setup_repository.dart';

void main() {
  test('all three codes are written, and a blank one is never verified', () {
    const bio = SchoolBio(
      name: ' School App ',
      yearFounded: 2005,
      codes: {
        'moes': SchoolCode(value: ' ME/VOC/071 ', verified: true),
        'unmc': SchoolCode(value: '  ', verified: true),
      },
    );
    final map = bio.toMap();
    final codes = map['codes'] as Map;

    expect(map['name'], 'School App');
    expect(codes.keys, ['moes', 'unmc', 'uhpab']);
    expect(codes['moes']['value'], 'ME/VOC/071');
    expect(codes['moes']['verified'], isTrue);
    expect(codes['unmc']['verified'], isFalse);
    expect(codes['uhpab']['value'], '');
  });

  test('a stored bio reads back', () {
    const bio = SchoolBio(
      name: 'School App',
      yearFounded: 2005,
      codes: {'uhpab': SchoolCode(value: 'U1', verified: true)},
    );
    final read = SchoolBio.fromMap(bio.toMap());

    expect(read.yearFounded, 2005);
    expect(read.code('uhpab').verified, isTrue);
    expect(read.code('moes').value, '');
  });

  test("the first Director's name always satisfies the rules", () {
    expect(SetupRepository.directorName('Mary Owner', 'm@x.com'), 'Mary Owner');
    expect(SetupRepository.directorName(null, 'mary@x.com'), 'mary');
    expect(SetupRepository.directorName(' ', 'm@x.com'), 'Director');
    expect(SetupRepository.directorName('a' * 150, 'm@x.com').length, 100);
  });
}
