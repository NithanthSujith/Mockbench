// Route file: wiring only. The screen lives in features/auth/screens (AUTH-06).
import { createFileRoute } from '@tanstack/react-router'
import { TokensScreen } from '../features/auth/screens/TokensScreen'

export const Route = createFileRoute('/_authed/account/tokens')({
  component: TokensScreen,
})
