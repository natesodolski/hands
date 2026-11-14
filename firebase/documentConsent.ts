export type UploadPolicy = { consentVersion: 2; processingMode: 'local-only'; storage: 'Firebase development emulators' };

export function validUploadPolicy(value: unknown): value is UploadPolicy {
  if (!value || typeof value !== 'object') return false;
  const policy = value as Record<string, unknown>;
  return policy.consentVersion === 2 && policy.processingMode === 'local-only' &&
    policy.storage === 'Firebase development emulators';
}

export function uploadNotice(filename: string, childName: string, policy: UploadPolicy): string {
  if (!validUploadPolicy(policy)) throw new Error('Upload processing configuration is unavailable.');
  return `${filename} will be uploaded for ${childName} and stored in the Firebase development emulators. ` +
    'Hands stores and validates this PDF so you can manage it here. This PDF is not used by the chatbot, ' +
    'and this feature does not send its content to an external AI provider. You can request deletion from Manage Documents. ' +
    'Deletion may take time while cleanup retries. Existing chat messages that quote PDF content remain unless separately removed. ' +
    'Emulator exports are separate local copies and are not erased by deleting this document in the running emulator. ' +
    'Hands provides informational support, not diagnosis or emergency services. Use only fictional test PDFs.';
}
