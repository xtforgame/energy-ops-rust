// 個人資料（名稱、頭像網址）與改密碼；改密碼後其他裝置的 session 會被後端撤掉。
import * as React from 'react';
import { Alert, Box, Button, Chip, Stack, TextField, Typography } from '@mui/material';
import { useGetIdentity, useTranslate } from 'react-admin';
import { authApi, meApi } from '../../api/platform';
import { ErrorAlert, Loading, PageHeader, useAction, useAsync } from './common';

const ProfilePage: React.FC = () => {
  const translate = useTranslate();
  const run = useAction();
  const { refetch } = useGetIdentity();
  const session = useAsync(() => authApi.session(), []);
  const [editor, setEditor] = React.useState<'profile' | 'password' | null>(null);
  const [name, setName] = React.useState('');
  const [picture, setPicture] = React.useState('');
  const [current, setCurrent] = React.useState('');
  const [next, setNext] = React.useState('');
  const [next2, setNext2] = React.useState('');
  const [saving, setSaving] = React.useState(false);
  const mismatch = !!next2 && next !== next2;
  const u = session.data?.user;
  return (
    <Box p={2} maxWidth={640}>
      <PageHeader title={translate('eo.profile.title')} />
      <ErrorAlert error={session.error} />
      {session.loading && <Loading />}
      {u && (
        <Stack gap={2}>
          <Box>
            <Typography component="h2" variant="subtitle1">{translate('eo.profile.basic')}</Typography>
            <Typography variant="body2" color="text.secondary">
              Email：{u.email || '—'}
              {session.data!.superUser && <Chip size="small" color="secondary" label={translate('eo.profile.superUser')} sx={{ ml: 1 }} />}
            </Typography>
            {editor !== 'profile' ? <>
              <Typography>{u.name || '—'}</Typography>
              {u.picture && <Typography variant="body2" sx={{ overflowWrap: 'anywhere' }}>{translate('eo.profile.picture')}：{u.picture}</Typography>}
              <Button disabled={editor !== null} onClick={() => { setName(u.name || ''); setPicture(u.picture || ''); setEditor('profile'); }}>{translate('ra.action.edit')}</Button>
            </> : <>
              <TextField disabled={saving} required fullWidth margin="dense" label={translate('eo.common.name')} value={name} onChange={e => setName(e.target.value)} inputProps={{ 'data-testid': 'profile-name' }} />
              <TextField disabled={saving} fullWidth margin="dense" label={translate('eo.profile.picture')} value={picture} onChange={e => setPicture(e.target.value)} />
              <Stack direction="row" gap={1} mt={2}>
                <Button variant="contained" disabled={saving || !name.trim()} data-testid="profile-save" onClick={async () => {
                  setSaving(true);
                  const ok = await run(() => meApi.updateProfile({ name: name.trim(), ...(picture.trim() ? { picture: picture.trim() } : {}) }), 'eo.profile.saved');
                  setSaving(false);
                  if (ok) { setEditor(null); session.reload(); refetch(); }
                }}>{translate('ra.action.save')}</Button>
                <Button disabled={saving} onClick={() => setEditor(null)}>{translate('ra.action.cancel')}</Button>
              </Stack>
            </>}
          </Box>
          <Box>
            {editor !== 'password' ? <Button disabled={editor !== null} onClick={() => { setCurrent(''); setNext(''); setNext2(''); setEditor('password'); }}>
              {translate('eo.profile.changePassword')}
            </Button> : <>
              <Typography component="h2" variant="subtitle1">{translate('eo.profile.changePassword')}</Typography>
              <Alert severity="info" sx={{ my: 1 }}>{translate('eo.profile.otherSessionsRevoked')}</Alert>
              <TextField disabled={saving} required fullWidth margin="dense" type="password" autoComplete="current-password" label={translate('eo.profile.currentPassword')} value={current} onChange={e => setCurrent(e.target.value)} />
              <TextField disabled={saving} required fullWidth margin="dense" type="password" autoComplete="new-password" label={translate('eo.profile.newPassword')} helperText={translate('eo.common.passwordHelp')} value={next} onChange={e => setNext(e.target.value)} />
              <TextField disabled={saving} required fullWidth margin="dense" type="password" autoComplete="new-password" label={translate('eo.profile.confirmPassword')}
                error={mismatch} helperText={mismatch && translate('eo.profile.passwordMismatch')} value={next2} onChange={e => setNext2(e.target.value)} />
              <Stack direction="row" gap={1} mt={2}>
                <Button variant="contained" disabled={saving || !current || next.length < 8 || next !== next2} onClick={async () => {
                  setSaving(true);
                  const ok = await run(() => meApi.changePassword(current, next), 'eo.profile.passwordChanged');
                  setSaving(false);
                  if (ok) {
                    setCurrent(''); setNext(''); setNext2(''); setEditor(null);
                  }
                }}>{translate('ra.action.save')}</Button>
                <Button disabled={saving} onClick={() => { setCurrent(''); setNext(''); setNext2(''); setEditor(null); }}>{translate('ra.action.cancel')}</Button>
              </Stack>
            </>}
          </Box>
        </Stack>
      )}
    </Box>
  );
};

export default ProfilePage;
