import * as React from 'react';
import { useState } from 'react';
import { useLocation } from 'react-router-dom';

import {
  Avatar,
  Box,
  Button,
  Card,
  CardActions,
  CircularProgress,
} from '@mui/material';
import LockIcon from '@mui/icons-material/Lock';
import {
  Form,
  required,
  TextInput,
  useTranslate,
  useLogin,
  useNotify,
} from 'react-admin';

const Login = () => {
  const [loading, setLoading] = useState(false);
  const translate = useTranslate();

  const notify = useNotify();
  const login = useLogin();
  const location = useLocation();

  const [mode, setMode] = useState<'loading' | 'local' | 'entra'>('loading');
  React.useEffect(() => {
    const controller = new AbortController();
    fetch('/auth/mode', { signal: controller.signal, cache: 'no-store' })
      .then(r => r.ok && r.headers.get('content-type')?.includes('application/json') ? r.json() : {})
      .then(d => setMode('mode' in d && d.mode === 'entra' ? 'entra' : 'local'))
      .catch(() => { if (!controller.signal.aborted) setMode('local'); });
    return () => controller.abort();
  }, []);
  if (mode === 'loading') return <CircularProgress />;
  if (mode === 'entra') return (
    <Box sx={{ display: 'grid', minHeight: '100vh', placeItems: 'center' }}>
      <Card sx={{ p: 4, textAlign: 'center' }}>
        <h2>EnergyOps</h2>
        <Button variant="contained" href="/auth/entra/login">使用 Microsoft 公司帳號登入</Button>
      </Card>
    </Box>
  );

  const handleSubmit = (auth: FormValues) => {
    setLoading(true);
    login(
      auth,
      location.state ? (location.state as any).nextPathname : '/'
    ).catch((error: Error) => {
      setLoading(false);
      notify(
        typeof error === 'string'
          ? error
          : typeof error === 'undefined' || !error.message
            ? 'ra.auth.sign_in_error'
            : error.message,
            {
              type: 'error',
              messageArgs: {
                  _:
                      typeof error === 'string'
                          ? error
                          : error && error.message
                            ? error.message
                            : undefined,
              },
            }
      );
    });
  };

  return (
    <Form onSubmit={handleSubmit} noValidate>
      <Box
        sx={{
          display: 'flex',
          flexDirection: 'column',
          minHeight: '100vh',
          alignItems: 'center',
          justifyContent: 'flex-start',
          background: 'url(/images/3056533.jpg)', // 'url(https://source.unsplash.com/random/1600x900)',
          backgroundRepeat: 'no-repeat',
          backgroundSize: 'cover',
        }}
      >
        <Card sx={{ minWidth: 300, marginTop: '6em' }}>
          <Box
            sx={{
              margin: '1em',
              display: 'flex',
              justifyContent: 'center',
            }}
          >
            <Avatar sx={{ bgcolor: 'secondary.main' }}>
              <LockIcon />
            </Avatar>
          </Box>
          {/* <Box
            sx={{
              marginTop: '1em',
              display: 'flex',
              justifyContent: 'center',
              color: theme => theme.palette.grey[500],
            }}
          >
            Hint: demo / demo
          </Box> */}
          <Box sx={{ padding: '0 1em 1em 1em' }}>
            <Box sx={{ marginTop: '1em' }}>
              <TextInput
                autoFocus
                source="email"
                type="email"
                label="Email"
                disabled={loading}
                validate={required()}
                fullWidth
              />
            </Box>
            <Box sx={{ marginTop: '1em' }}>
              <TextInput
                source="password"
                label={translate('ra.auth.password')}
                type="password"
                disabled={loading}
                validate={required()}
                fullWidth
              />
            </Box>
          </Box>
          <CardActions sx={{ padding: '0 1em 1em 1em' }}>
            <Button
              variant="contained"
              type="submit"
              color="primary"
              disabled={loading}
              fullWidth
            >
              {loading && (
                <CircularProgress size={25} thickness={2} />
              )}
              {translate('ra.auth.sign_in')}
            </Button>
          </CardActions>
        </Card>
      </Box>
    </Form>
  );
};

export default Login;

interface FormValues {
    email?: string;
    password?: string;
}
