import 'package:cloud_functions/cloud_functions.dart';
import 'package:flutter/material.dart';
import 'package:url_launcher/url_launcher.dart';

Future<Uri> _fileUrl(String orgId, String announcementId, String fileId) async {
  final result = await FirebaseFunctions.instanceFor(region: 'me-central2')
      .httpsCallable('getMyGuardianAnnouncementFile')
      .call({'orgId': orgId, 'announcementId': announcementId, 'fileId': fileId});
  final data = result.data;
  final url = data is Map ? data['url'] : null;
  final uri = url is String ? Uri.tryParse(url) : null;
  if (uri == null || uri.scheme != 'https') {
    throw const FormatException('تعذر الحصول على رابط الملف');
  }
  return uri;
}

class AnnouncementPrivateImage extends StatefulWidget {
  const AnnouncementPrivateImage({super.key, required this.orgId, required this.announcementId, required this.fileId});
  final String orgId;
  final String announcementId;
  final String fileId;
  @override
  State<AnnouncementPrivateImage> createState() => _AnnouncementPrivateImageState();
}

class _AnnouncementPrivateImageState extends State<AnnouncementPrivateImage> {
  late Future<Uri> _url;
  @override
  void initState() { super.initState(); _url = _load(); }
  @override
  void didUpdateWidget(covariant AnnouncementPrivateImage oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.orgId != widget.orgId || oldWidget.announcementId != widget.announcementId || oldWidget.fileId != widget.fileId) _url = _load();
  }
  Future<Uri> _load() => _fileUrl(widget.orgId, widget.announcementId, widget.fileId);
  void _retry() => setState(() => _url = _load());

  @override
  Widget build(BuildContext context) => FutureBuilder<Uri>(
    future: _url,
    builder: (context, snapshot) {
      if (snapshot.connectionState != ConnectionState.done) return const Padding(padding: EdgeInsets.all(12), child: Center(child: CircularProgressIndicator()));
      if (snapshot.hasError || !snapshot.hasData) return TextButton.icon(onPressed: _retry, icon: const Icon(Icons.refresh), label: const Text('تعذر تحميل الصورة، إعادة المحاولة'));
      return Padding(
        padding: const EdgeInsets.symmetric(vertical: 8),
        child: Image.network(snapshot.data.toString(), height: 180, fit: BoxFit.contain,
          loadingBuilder: (context, child, progress) => progress == null ? child : const Center(child: CircularProgressIndicator()),
          errorBuilder: (context, error, stackTrace) => TextButton.icon(onPressed: _retry, icon: const Icon(Icons.refresh), label: const Text('تعذر عرض الصورة، إعادة المحاولة'))),
      );
    },
  );
}

class AnnouncementPrivateAttachment extends StatefulWidget {
  const AnnouncementPrivateAttachment({super.key, required this.orgId, required this.announcementId, required this.file});
  final String orgId;
  final String announcementId;
  final Map file;
  @override
  State<AnnouncementPrivateAttachment> createState() => _AnnouncementPrivateAttachmentState();
}

class _AnnouncementPrivateAttachmentState extends State<AnnouncementPrivateAttachment> {
  bool _loading = false;
  String? _error;
  Future<void> _open() async {
    setState(() { _loading = true; _error = null; });
    try {
      final uri = await _fileUrl(widget.orgId, widget.announcementId, '${widget.file['id'] ?? ''}');
      if (!await launchUrl(uri, mode: LaunchMode.externalApplication)) throw StateError('تعذر فتح الملف');
    } catch (_) {
      if (mounted) setState(() => _error = 'تعذر فتح المرفق. يرجى المحاولة مرة أخرى.');
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final name = widget.file['name'] is String ? widget.file['name'] as String : 'مرفق';
    final type = widget.file['contentType'] is String ? widget.file['contentType'] as String : '';
    final size = widget.file['sizeBytes'];
    final inline = type == 'application/pdf' || type.startsWith('image/');
    return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
      TextButton.icon(
        onPressed: _loading ? null : _open,
        icon: _loading ? const SizedBox(width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2)) : Icon(inline ? Icons.open_in_new : Icons.download),
        label: Text('$name${type.isEmpty ? '' : ' • $type'}${size is num ? ' • ${(size / 1024 / 1024).toStringAsFixed(2)} MB' : ''}'),
      ),
      if (_error != null) Text(_error!, style: TextStyle(color: Theme.of(context).colorScheme.error)),
    ]);
  }
}
