"use client"

import { useRouter } from "next/navigation"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Lock, ArrowLeft, AlertTriangle, LogOut } from "lucide-react"
import { authClient } from "@/lib/auth-client"
import { toast } from "sonner"

export default function ForbiddenPage() {
  const router = useRouter()

  const handleLogout = async () => {
    await authClient.signOut({
      fetchOptions: {
        onRequest: () => {
          toast.loading("Logging out...")
        },
        onSuccess: () => {
          toast.dismiss()
          router.push("/")
          toast.success("Logged out successfully")
        },
        onError: (ctx) => {
          toast.dismiss()
          toast.error(ctx.error.message)
        },
      },
    })
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-red-50 to-pink-50">
      <Card className="w-full max-w-md text-center border-red-200 shadow-lg">
        <CardHeader>
          <div className="mx-auto mb-4 flex h-24 w-24 items-center justify-center rounded-full bg-red-100 border-4 border-red-200">
            <Lock className="h-12 w-12 text-red-500" />
          </div>
          <CardTitle className="text-2xl text-red-800">Access Forbidden</CardTitle>
          <CardDescription className="text-red-700">
            You don&apos;t have permission to access this resource. Please contact your administrator if you believe this is an error.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="text-sm text-red-600 bg-red-50 p-3 rounded-lg border border-red-200">
            <div className="flex items-center gap-2 justify-center">
              <AlertTriangle className="h-4 w-4" />
              <span>Error 403 - Forbidden</span>
            </div>
          </div>
          <div className="flex flex-col gap-3">
            <Button variant="destructive" onClick={handleLogout} className="text-white">
              <LogOut className="mr-2 h-4 w-4" />
              Logout
            </Button>
            <Button
              variant="outline"
              onClick={() => window.history.back()}
              className="border-red-300 text-red-700 hover:bg-red-50"
            >
              <ArrowLeft className="mr-2 h-4 w-4" />
              Go Back
            </Button>
          </div>
        </CardContent>
      </Card>
    </div>
  )
}
