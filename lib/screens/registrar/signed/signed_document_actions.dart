// ignore_for_file: invalid_use_of_protected_member

part of 'signed_document_screen.dart';

extension _SignedDocumentActions on _SignedDocumentScreenState {
  /// Runs [work], then shows [done]; failures show their message.
  Future<void> _run(Future<void> Function() work, String done) async {
    final messenger = ScaffoldMessenger.of(context);
    setState(() => _busy = true);
    try {
      await work();
      messenger.showSnackBar(SnackBar(content: Text(done)));
    } on AppFailure catch (e) {
      messenger.showSnackBar(SnackBar(content: Text(e.message)));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<bool> _confirm(String title, String body, String action) async {
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text(title),
        content: Text(body),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(ctx, false),
            child: const Text('Cancel'),
          ),
          TextButton(
            onPressed: () => Navigator.pop(ctx, true),
            child: Text(action),
          ),
        ],
      ),
    );
    return ok == true && mounted;
  }

  /// A note to one person; failing to send never undoes the change.
  Future<void> _tell(
    String toUid,
    NoticeKind kind,
    SignedDocument d,
    String body,
    StaffAccount? from,
  ) async {
    try {
      await NoticeRepository().send(
        toUid: toUid,
        kind: kind,
        title: '${d.title}: ${d.studentName}',
        body: body,
        fromName: from?.name ?? '',
        ref: (type: 'signed_document', id: d.id),
      );
    } on AppFailure {
      // The document still shows in their list.
    }
  }

  Future<void> _sign(SignedDocument d, StaffAccount? account) async {
    if (account == null) return;
    final verifies = StaffAccess.of(context).isRegistrar &&
        d.preparedBy != null &&
        d.preparedBy!.uid != account.id;
    if (!await _confirm(
      'Sign this document?',
      'Your name, initials, position and date will be printed on it'
      '${verifies ? ', with your verification mark for ${d.preparedBy!.name}\'s work' : ''}. '
      'Editing it later clears every signature.',
      'Sign',
    )) {
      return;
    }
    await _run(
      () => _repository.sign(
        d,
        name: account.name,
        position: account.positionLabel,
        verify: StaffAccess.of(context).isRegistrar,
      ),
      'Signed.',
    );
  }

  Future<void> _return(SignedDocument d, StaffAccount? account) async {
    final controller = TextEditingController();
    final reason = await showDialog<String>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Return to the Registrar'),
        content: TextField(
          controller: controller,
          maxLength: 300,
          maxLines: 3,
          decoration: const InputDecoration(labelText: 'What needs fixing?'),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(ctx),
            child: const Text('Cancel'),
          ),
          TextButton(
            onPressed: () => Navigator.pop(ctx, controller.text.trim()),
            child: const Text('Return'),
          ),
        ],
      ),
    );
    controller.dispose();
    if (reason == null || reason.isEmpty || !mounted) return;
    await _run(() async {
      await _repository.returnIt(d, reason);
      await _tell(d.createdBy, NoticeKind.documentReturned, d, reason, account);
    }, 'Returned.');
  }

  Future<void> _addSigner(SignedDocument d, StaffAccount? account) async {
    final signers = <StaffAccount>[];
    try {
      signers.addAll(await StaffRepository().signers());
    } on AppFailure catch (e) {
      ScaffoldMessenger.of(context)
          .showSnackBar(SnackBar(content: Text(e.message)));
      return;
    }
    if (!mounted) return;
    final chosen = await showDialog<StaffAccount>(
      context: context,
      builder: (ctx) => SimpleDialog(
        title: const Text('Who should sign as well?'),
        children: [
          if (signers.isEmpty)
            const Padding(
              padding: EdgeInsets.all(16),
              child: Text('No active Principal or Deputy found.'),
            ),
          for (final s in signers)
            SimpleDialogOption(
              onPressed: () => Navigator.pop(ctx, s),
              child: Text('${s.name}, ${s.positionLabel}'),
            ),
        ],
      ),
    );
    if (chosen == null || !mounted) return;
    await _run(() async {
      await _repository.setSigner(
        d,
        signerUid: chosen.id,
        signerName: chosen.name,
      );
      await _tell(
        chosen.id,
        NoticeKind.signatureRequest,
        d,
        'Please review and sign, or return it with a reason.',
        account,
      );
    }, 'Sent to ${chosen.name}.');
  }

  Future<void> _removeSigner(SignedDocument d) =>
      _run(() => _repository.removeSigner(d), 'Signer removed.');

  Future<void> _edit(SignedDocument d) async {
    if (d.signatures.isNotEmpty &&
        !await _confirm(
          'Edit this document?',
          'Editing clears every signature on it. It goes back to the signer '
              'if one is chosen.',
          'Edit',
        )) {
      return;
    }
    if (!mounted) return;
    await Navigator.of(context).push<void>(
      MaterialPageRoute(builder: (_) => ResultDocumentScreen(existing: d)),
    );
  }

  Future<void> _release(SignedDocument d) async {
    if (!await _confirm(
      'Release this document?',
      'A released document never changes. A correction becomes a new '
      'document.',
      'Release',
    )) {
      return;
    }
    await _run(() => _repository.release(d), 'Released.');
  }

  Future<void> _delete(SignedDocument d) async {
    if (!await _confirm(
      'Delete this document?',
      'It is removed for good. Results are not affected.',
      'Delete',
    )) {
      return;
    }
    await _run(() async {
      await _repository.delete(d);
      if (mounted) Navigator.of(context).pop();
    }, 'Deleted.');
  }

  Future<void> _savePdf(SignedDocument d, ResultDocument document) async {
    final logo = (await SchoolRepository().fetchBio()).logo;
    if (!mounted) return;
    final photo = await StudentBioRepository()
        .officialPhoto(StudentNumber.bioKey(d.studentNumber));
    if (!mounted) return;
    await saveToPhone(
      context,
      '${d.kind}_signed_${StudentNumber.bioKey(d.studentNumber)}.pdf',
      resultPdf(
        document,
        logo: logo,
        photo: photo,
        signatures: [
          for (final s in d.signatures)
            (name: s.printedName, position: s.position, date: s.signedAt),
        ],
        marks: [
          if (d.preparedBy != null) 'Prepared by: ${d.preparedBy!.line()}',
          if (d.verifiedBy != null) 'Verified by: ${d.verifiedBy!.line()}',
        ],
      ),
    );
  }
}
