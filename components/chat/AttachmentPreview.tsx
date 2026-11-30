'use client';

import { Download, ExternalLink, FileText } from 'lucide-react';
import { Modal } from '@/components/ui/Modal';
import type { ChatAttachmentView } from '@/lib/actions/chat';
import { formatSize } from '@/lib/chat/model';

export type PreviewKind = 'image' | 'pdf' | 'file';

/** How an attachment opens in the preview (QA item 32). */
export function previewKind(a: Pick<ChatAttachmentView, 'type' | 'name' | 'image'>): PreviewKind {
  if (a.image) return 'image';
  if (a.type === 'application/pdf' || /\.pdf$/i.test(a.name)) return 'pdf';
  return 'file';
}

/**
 * In-app preview for a chat attachment, like Slack: images in a lightbox,
 * PDFs in the browser's viewer, anything else as a file card with Download.
 * The links are short-lived signed URLs from private storage.
 */
export function AttachmentPreview({ file, onClose }: { file: ChatAttachmentView | null; onClose: () => void }) {
  const kind = file ? previewKind(file) : 'file';
  return (
    <Modal
      open={file !== null}
      onClose={onClose}
      width={kind === 'file' ? 460 : 960}
      className={`apv apv-${kind}`}
      title={file?.name ?? ''}
      titleAside={file ? <span className="small muted">{formatSize(file.size)}</span> : null}
      footer={
        file?.url ? (
          <>
            {kind !== 'file' ? (
              <a className="btn btn-quiet" href={file.url} target="_blank" rel="noopener noreferrer">
                <ExternalLink size={14} aria-hidden="true" />
                Open in new tab
              </a>
            ) : null}
            <a className="btn" href={file.url} download={file.name}>
              <Download size={14} aria-hidden="true" />
              Download
            </a>
          </>
        ) : null
      }
    >
      {!file ? null : !file.url ? (
        <p className="m-0 text-muted">This file is no longer available.</p>
      ) : kind === 'image' ? (
        <div className="apv-stage">
          {/* Signed URLs from private storage; next/image cannot optimise them. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={file.url} alt={file.name} />
        </div>
      ) : kind === 'pdf' ? (
        <iframe className="apv-pdf" src={file.url} title={`Preview of ${file.name}`} />
      ) : (
        <div className="apv-file">
          <FileText size={28} aria-hidden="true" />
          <div>
            <b>{file.name}</b>
            <span>
              {formatSize(file.size)} · {file.type || 'File'}
            </span>
            <span>There is no preview for this type of file. Download it to open it.</span>
          </div>
        </div>
      )}
    </Modal>
  );
}
