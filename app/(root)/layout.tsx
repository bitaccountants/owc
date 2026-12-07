import { redirect } from "next/navigation"
import { ADMIN_EMAIL } from "@/lib/admin"
import { auth } from "@/lib/auth"
import { headers } from "next/headers"
import { UserProvider } from "@/context/UserContext"
import TopNav from "@/components/top-nav"
import prisma from "@/lib/prisma"

async function countOpenErrors() {
   try {
      return await prisma.pullError.count({ where: { status: "open" } })
   } catch {
      return 0
   }
}

export default async function DashboardLayout({
   children,
}: {
   children: React.ReactNode
}) {
   const session = await auth.api.getSession({
      headers: await headers()
   })

   if (!session) {
      return redirect("/sign-in")
   }

   if (session.user.email !== ADMIN_EMAIL) {
      return redirect("/error/403")
   }

   const user = session.user;
   return (
      <UserProvider user={user}>
         <TopNav openErrors={await countOpenErrors()} />
         <div className="mx-auto w-full max-w-[1400px] px-4 py-6 sm:px-7">{children}</div>
      </UserProvider>
   )
}
