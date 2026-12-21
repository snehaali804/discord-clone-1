import { Router, Request, Response, NextFunction } from 'express';
import { AuthService } from './auth.service';
import { validate } from '../../middleware/validate';
import { authenticate } from '../../middleware/auth';
import { RegisterSchema, LoginSchema, UpdateProfileSchema } from '@discord-clone/shared';
import { config } from '../../config';

const router = Router();

const cookieOptions = {
  httpOnly: true,
  secure: config.cookieSecure,
  sameSite: 'lax' as const,
  maxAge: 30 * 24 * 60 * 60 * 1000,
  path: '/',
};

router.post('/register', validate(RegisterSchema), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { user, token } = await AuthService.register(req.body);
    res.cookie(config.cookieName, token, cookieOptions);
    res.status(201).json({ user, token });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

router.post('/login', validate(LoginSchema), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { user, token } = await AuthService.login(req.body);
    res.cookie(config.cookieName, token, cookieOptions);
    res.status(200).json({ user, token });
  } catch (err: any) {
    res.status(401).json({ error: err.message });
  }
});

router.post('/logout', authenticate, async (req: Request, res: Response, next: NextFunction) => {
  try {
    if (req.sessionToken) {
      await AuthService.logout(req.sessionToken);
    }
    res.clearCookie(config.cookieName, { path: '/' });
    res.status(200).json({ message: 'Logged out successfully' });
  } catch (err) {
    next(err);
  }
});

router.get('/me', authenticate, (req: Request, res: Response) => {
  res.status(200).json({ user: req.user });
});

router.patch('/profile', authenticate, validate(UpdateProfileSchema), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const updated = await AuthService.updateProfile(req.user!.id, req.body);
    res.status(200).json({ user: updated });
  } catch (err) {
    next(err);
  }
});

export const authRouter = router;
