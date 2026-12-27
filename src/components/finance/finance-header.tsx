import { useLayoutEffect, useRef, type ReactNode } from 'react'

export function FinanceHeader({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const header = ref.current!
    const page = header.parentElement!
    // Wrapped filters and workspace names can change height after hydration.
    const measure = () => {
      const height = header.getBoundingClientRect().height
      const compact = height < window.innerHeight * 0.4
      header.style.position = compact ? '' : 'static'
      page.style.setProperty('--finance-offset', getComputedStyle(header).position === 'sticky' ? height + 'px' : '0px')
    }
    const observer = new ResizeObserver(measure)
    observer.observe(header)
    window.addEventListener('resize', measure)
    measure()
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', measure)
      page.style.removeProperty('--finance-offset')
    }
  }, [])

  return (
    <div ref={ref} data-finance-header className="-mt-3 bg-slate-50 pt-3 xl:sticky xl:top-0 xl:z-20 xl:pb-2 print:static [&>section]:mb-0 [&>div:first-child>div]:gap-2 [&>div:first-child_:is(a,button)]:h-auto [&>div:first-child_:is(a,button)]:min-h-10 [&>div:first-child_:is(a,button)]:max-w-full [&>div:first-child_:is(a,button)]:whitespace-normal max-sm:[&>div:first-child_:is(a,button)]:w-full max-xl:mb-3">
      {children}
    </div>
  )
}
