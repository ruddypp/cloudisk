'use client';

import { useEffect, useRef, useState } from 'react';
import { AVATAR_MIME_TYPES, MAX_AVATAR_BYTES } from '@sfs/contracts';
import { ApiError } from '@/lib/api-client';
import { useAuth } from '@/lib/auth-context';
import { useAccount } from '@/lib/use-account';
import { Avatar } from '@/components/avatar';
import { Modal, ModalActions } from '@/components/ui/modal';
import { Button, ErrorNote } from '@/components/ui/primitives';

/**
 * Name and picture, and nothing else.
 *
 * Everything an account can be is not one dialog: what someone is called and
 * what they look like is a different task from how the app behaves and what the
 * password is, and the two are opened from different places. Settings holds the
 * rest.
 *
 * The picture is applied the moment it is chosen rather than on save. It is the
 * one field where the result is the feedback — you either see your face or you
 * do not — and holding it behind a button would mean showing a preview that is
 * indistinguishable from the real thing.
 */
export function ProfileDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { user } = useAuth();
  const { updateProfile, uploadAvatar, removeAvatar } = useAccount();
  const fileRef = useRef<HTMLInputElement>(null);

  const [name, setName] = useState(user?.displayName ?? '');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);

  useEffect(() => {
    if (!open) return;
    setName(user?.displayName ?? '');
    setError(null);
  }, [open, user?.displayName]);

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    setSaving(true);
    setError(null);

    try {
      // An emptied field is a request to have no display name, which the API
      // distinguishes from "leave it alone" by null rather than by omission.
      await updateProfile({ displayName: name.trim() || null });
      onClose();
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'Could not save your profile.');
    } finally {
      setSaving(false);
    }
  }

  async function handlePicked(file: File | undefined) {
    if (!file) return;

    // Checked here as well as at the API, so an oversized image fails
    // immediately instead of after two megabytes have gone over the wire.
    if (file.size > MAX_AVATAR_BYTES) {
      setError(`Pick an image under ${Math.round(MAX_AVATAR_BYTES / 1024 / 1024)} MB.`);
      return;
    }

    setUploading(true);
    setError(null);
    try {
      await uploadAvatar(file);
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'Could not use that image.');
    } finally {
      setUploading(false);
    }
  }

  return (
    <Modal open={open} onClose={onClose} title="Profile">
      <form onSubmit={handleSubmit} className="flex flex-col gap-5">
        <div className="flex items-center gap-4">
          <Avatar user={user} size="lg" />

          <div className="flex min-w-0 flex-col gap-2">
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                loading={uploading}
                onClick={() => fileRef.current?.click()}
              >
                {user?.avatarUrl ? 'Change picture' : 'Add picture'}
              </Button>

              {user?.avatarUrl ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => void removeAvatar().catch(() => setError('Could not remove it.'))}
                >
                  Remove
                </Button>
              ) : null}
            </div>

            <p className="text-[12px] text-faint">JPEG, PNG or WebP, up to 2 MB.</p>
          </div>

          <input
            ref={fileRef}
            type="file"
            accept={AVATAR_MIME_TYPES.join(',')}
            className="sr-only"
            onChange={(event) => {
              void handlePicked(event.target.files?.[0]);
              event.target.value = '';
            }}
          />
        </div>

        <div className="flex flex-col gap-1.5">
          <label htmlFor="profile-name" className="text-[13px] font-semibold text-ink">
            Name
          </label>
          <input
            id="profile-name"
            value={name}
            maxLength={80}
            placeholder="What should we call you?"
            onChange={(event) => setName(event.target.value)}
            className="h-11 rounded-control border border-line-strong bg-surface px-3.5 text-sm text-ink transition-colors placeholder:text-faint focus:border-ink"
          />
        </div>

        <div className="flex flex-col gap-1.5">
          <span className="text-[13px] font-semibold text-ink">Email</span>
          {/* Read-only: the address is what the account was verified against. */}
          <p className="flex h-11 items-center rounded-control bg-sunken px-3.5 text-sm text-muted">
            {user?.email}
          </p>
        </div>

        {error ? <ErrorNote>{error}</ErrorNote> : null}

        <ModalActions>
          <Button type="button" variant="secondary" size="sm" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" size="sm" loading={saving}>
            Save
          </Button>
        </ModalActions>
      </form>
    </Modal>
  );
}
