import { createServerClient } from '@supabase/ssr'
import { NextResponse, type NextRequest } from 'next/server'

export async function proxy(request: NextRequest) {
  let supabaseResponse = NextResponse.next({
    request,
  })

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll()
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value))
          supabaseResponse = NextResponse.next({
            request,
          })
          cookiesToSet.forEach(({ name, value, options }) =>
            supabaseResponse.cookies.set(name, value, options)
          )
        },
      },
    }
  )

  // IMPORTANT: Avoid writing any logic between createServerClient and
  // supabase.auth.getUser(). A simple mistake could make it very hard to debug
  // issues with users being randomly logged out.

  const {
    data: { user },
  } = await supabase.auth.getUser()

  const pathname = request.nextUrl.pathname
  // Supabase may have rotated or cleared session cookies during getUser().
  function redirect(url: URL) {
    const response = NextResponse.redirect(url)
    for (const cookie of supabaseResponse.cookies.getAll()) response.cookies.set(cookie)
    response.headers.set('Cache-Control', 'private, no-store')
    return response
  }
  const appRouteRedirects = [
    '/dashboard',
    '/income',
    '/expenses',
    '/transactions',
    '/time',
    '/onboarding',
    '/profile',
    '/workspaces',
    '/addons',
    '/upgrade',
    '/clients',
    '/invoices',
    '/contracts',
    '/employees',
    '/locations',
    '/shifts',
    '/products',
    '/inventory',
    '/stock-movements',
    '/settings',
  ]
  const matchingLegacyRoute = appRouteRedirects.find((route) => pathname === route || pathname.startsWith(`${route}/`))
  if (matchingLegacyRoute) {
    const url = request.nextUrl.clone()
    url.pathname = `/app${pathname}`
    return redirect(url)
  }

  const protectedRoutes = ['/app']
  const workspaceRequiredRoutes = ['/app/dashboard', '/app/income', '/app/expenses', '/app/time', '/app/transactions']
  const isProtectedRoute = protectedRoutes.some((route) => pathname.startsWith(route))

  if (!user && isProtectedRoute) {
    const url = request.nextUrl.clone()
    url.pathname = '/login'
    url.searchParams.set('next', `${pathname}${request.nextUrl.search}`)
    return redirect(url)
  }

  if (user) {
    const { count, error } = await supabase
      .from('companies')
      .select('id', { count: 'exact', head: true })
      .eq('owner_id', user.id)

    if (error) {
      console.error('Failed to check onboarding status:', error)
      return supabaseResponse
    }

    const hasCompany = (count ?? 0) > 0

    if (pathname === '/login' && !request.nextUrl.searchParams.has('error')) {
      const url = request.nextUrl.clone()
      url.pathname = hasCompany ? '/app/dashboard' : '/app/onboarding'
      return redirect(url)
    }

    if (!hasCompany && workspaceRequiredRoutes.some((route) => pathname.startsWith(route))) {
      const url = request.nextUrl.clone()
      url.pathname = '/app/onboarding'
      return redirect(url)
    }

  }

  return supabaseResponse
}

export const config = {
  matcher: [
    /*
     * Match all request paths except for the ones starting with:
     * - _next/static (static files)
     * - _next/image (image optimization files)
     * - favicon.ico (favicon file)
     * Feel free to modify this pattern to include more paths.
     */
    '/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)',
  ],
}
