"use client";

import {
  CircleHelp,
  CreditCard,
  LogOut,
  Settings,
  UserRound,
  Zap,
} from "lucide-react";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

type UserProfileMenuProps = {
  name: string;
  email: string;
  imageUrl?: string | null;
  onSignOut: () => void;
};

export function UserProfileMenu({ name, email, imageUrl, onSignOut }: UserProfileMenuProps) {
  const initials = name
    .split(" ")
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? "")
    .join("");

  const itemClass =
    "min-h-9 cursor-pointer gap-2.5 rounded-lg px-2.5 text-sm font-medium text-foreground/90 focus:bg-accent focus:text-foreground";

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          aria-label="Open user profile menu"
          className="size-11 cursor-pointer rounded-full p-0 focus-visible:border-transparent focus-visible:ring-0 focus-visible:ring-offset-0"
        >
          <Avatar className="size-6 ring-2 ring-destructive ring-offset-1 ring-offset-background after:border-0">
            {imageUrl ? <AvatarImage src={imageUrl} alt={name} /> : null}
            <AvatarFallback>{initials || "?"}</AvatarFallback>
          </Avatar>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        sideOffset={10}
        className="flex w-56 flex-col gap-0.5 rounded-2xl bg-popover/95 p-1.5 shadow-[0_8px_30px_rgb(0_0_0/0.28)] backdrop-blur-sm"
      >
        <DropdownMenuLabel className="px-2.5 py-2">
          <p className="truncate text-sm font-medium text-foreground">{name}</p>
          <p className="mt-0.5 truncate text-xs font-normal text-muted-foreground">{email}</p>
        </DropdownMenuLabel>
        <DropdownMenuSeparator className="-mx-1.5 my-1" />
        <DropdownMenuItem asChild className={itemClass}>
          <a href="#">
            <UserRound strokeWidth={1.75} className="text-muted-foreground" />
            <span>Profile</span>
          </a>
        </DropdownMenuItem>
        <DropdownMenuItem asChild className={itemClass}>
          <a href="#">
            <CreditCard strokeWidth={1.75} className="text-muted-foreground" />
            <span>Subscription</span>
            <span className="ml-auto inline-flex items-center gap-1 rounded-md bg-destructive/90 px-1.5 py-0.5 text-[10px] font-semibold text-foreground">
              <Zap className="size-2.5 fill-current" />
              PRO
            </span>
          </a>
        </DropdownMenuItem>
        <DropdownMenuItem asChild className={itemClass}>
          <a href="#">
            <Settings strokeWidth={1.75} className="text-muted-foreground" />
            <span>Settings</span>
          </a>
        </DropdownMenuItem>
        <DropdownMenuSeparator className="-mx-1.5 my-1" />
        <DropdownMenuItem asChild className={itemClass}>
          <a href="#">
            <CircleHelp strokeWidth={1.75} className="text-muted-foreground" />
            <span>Help center</span>
          </a>
        </DropdownMenuItem>
        <DropdownMenuItem
          onSelect={onSignOut}
          className={`${itemClass} text-foreground/90 focus:bg-destructive/10 focus:text-foreground`}
        >
          <LogOut strokeWidth={1.75} className="text-muted-foreground" />
          <span>Sign out</span>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
