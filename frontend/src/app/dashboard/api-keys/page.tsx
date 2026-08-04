import { redirect } from 'next/navigation';

export default function ApiKeysPage() {
  redirect('/dashboard/website?subtab=widget');
}
