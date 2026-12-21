import { redirect } from 'next/navigation'

export default function WealthRedirect() {
  redirect('/balances')
}
