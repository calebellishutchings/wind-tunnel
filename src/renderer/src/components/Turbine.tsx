export function Turbine() {
  return (
    <svg className="turbine-logo" viewBox="0 0 52 52" aria-label="Wind tunnel turbine" role="img">
      <circle cx="26" cy="26" r="24" fill="none" stroke="currentColor" strokeWidth="2" />
      {Array.from({ length: 8 }, (_, i) => (
        <path
          key={i}
          transform={`rotate(${i * 45} 26 26)`}
          d="M25 21 C17 18 16 10 24 7 C23 12 30 14 29 20 Z"
          fill="currentColor"
        />
      ))}
      <circle cx="26" cy="26" r="5" fill="currentColor" />
    </svg>
  )
}
