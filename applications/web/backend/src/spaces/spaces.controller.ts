import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Query,
  MaxFileSizeValidator,
  Param,
  ParseFilePipe,
  Patch,
  Post,
  UploadedFile,
  UploadedFiles,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor, FilesInterceptor } from '@nestjs/platform-express';
import {
  ApiBearerAuth,
  ApiExtraModels,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  getSchemaPath,
} from '@nestjs/swagger';
import { diskStorage } from 'multer';
import { join } from 'path';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { RequirePermissions } from '../auth/decorators/require-permissions.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionsGuard } from '../auth/guards/permissions.guard';
import { Public } from '../auth/decorators/public.decorator';
import type { JwtPayload } from '../auth/strategies/jwt.strategy';
import { CreateSpaceDto } from './dto/create-space.dto';
import { UpdateSpaceDto } from './dto/update-space.dto';
import { SpacePublicDto } from './dto/space-public.dto';
import { SpacesService } from './spaces.service';
import { PhotoFilePipe } from './photo-file.pipe';

/*
 * Photos land in uploads/spaces/ relative to cwd. Uploads are served publicly, so only images are
 * kept, and the file extension comes from the image type, never from the uploaded name.
 */
const PHOTO_TYPES: Record<string, string> = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp' };
const photoStorage = diskStorage({
  destination: join(process.cwd(), 'uploads', 'spaces'),
  filename: (_req, file, cb) => {
    const unique = `${Date.now()}-${Math.round(Math.random() * 1e9)}`;
    cb(null, `${unique}${PHOTO_TYPES[file.mimetype]}`);
  },
});
/*
 * Hard upload limits at twice the allowed size: a file a little too big still gets the usual
 * validation reply, a huge one is stopped before it fills memory or disk.
 */
const MB = 1024 * 1024;
const photoUpload = {
  storage: photoStorage,
  limits: { fileSize: 10 * MB },
  fileFilter: (_req: unknown, file: Express.Multer.File, cb: (e: Error | null, ok: boolean) => void) =>
    PHOTO_TYPES[file.mimetype] ? cb(null, true) : cb(new BadRequestException('Photos must be JPEG, PNG or WebP images'), false),
};

@ApiTags('spaces')
@ApiBearerAuth()
@ApiExtraModels(SpacePublicDto)
@Controller('spaces')
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class SpacesController {
  constructor(private spacesService: SpacesService) { }

  // POST /spaces  — create with optional photos
  @Post()
  @UseInterceptors(FilesInterceptor('photos', 10, photoUpload))
  create(
    @Body() dto: CreateSpaceDto,
    @CurrentUser() user: JwtPayload,
    @UploadedFiles(
      new PhotoFilePipe({
        validators: [new MaxFileSizeValidator({ maxSize: 5 * 1024 * 1024 })],
        fileIsRequired: false,
      }),
    )
    files?: Express.Multer.File[],
  ) {
    const photoKeys = (files ?? []).map((f) => f.filename);
    return this.spacesService.create(dto, user, photoKeys);
  }

  // GET /spaces — list caller's spaces
  @Get()
  findAll(@CurrentUser() user: JwtPayload) {
    return this.spacesService.findAll(user);
  }

  // GET /spaces/nearby?lat=...&lng=...&radiusKm=...
  @Public()
  @Get('nearby')
  nearby(
    @Query('lat') lat: string,
    @Query('lng') lng: string,
    @Query('radiusKm') radiusKm = '5',
  ) {
    return this.spacesService.searchNearby(
      Number(lat),
      Number(lng),
      Number(radiusKm),
    );
  }

  // GET /spaces/:id
  @ApiTags('🆕 New / changed')
  @ApiOperation({
    summary: '🆕 CHANGED 08 Nov · Get one parking lot (drivers can now read approved lots)',
    description:
      'Owner and admin get the full lot, including cameras and counts. ' +
      'Any other signed-in user (driver) gets approved lots only, with public fields, ' +
      'hourly price per vehicle type and signed photo links (valid 15 minutes). ' +
      'A pending or suspended lot answers 404 to drivers.',
  })
  @ApiOkResponse({
    description: 'Driver view shown below; owners and admins get the full lot row',
    schema: { $ref: getSchemaPath(SpacePublicDto) },
  })
  @ApiNotFoundResponse({ description: 'Lot does not exist, or is not approved (for drivers)' })
  @Get(':id')
  findOne(@Param('id') id: string, @CurrentUser() user: JwtPayload) {
    return this.spacesService.findOne(id, user);
  }

  // PATCH /spaces/:id
  @Patch(':id')
  update(
    @Param('id') id: string,
    @Body() dto: UpdateSpaceDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.spacesService.update(id, dto, user);
  }

  // DELETE /spaces/:id
  @Delete(':id')
  remove(@Param('id') id: string, @CurrentUser() user: JwtPayload) {
    return this.spacesService.remove(id, user);
  }

  // POST /spaces/:id/infer — run AI inference on uploaded image
  @Post(':id/infer')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 10 * MB } }))
  inferOccupancy(
    @Param('id') id: string,
    @CurrentUser() user: JwtPayload,
    @UploadedFile(
      new ParseFilePipe({
        validators: [new MaxFileSizeValidator({ maxSize: 5 * 1024 * 1024 })],
        fileIsRequired: true,
      }),
    )
    file: Express.Multer.File,
  ) {
    return this.spacesService.inferOccupancy(id, user, file);
  }

  // POST /spaces/:id/photos — add more photos later
  @Post(':id/photos')
  @UseInterceptors(FilesInterceptor('photos', 10, photoUpload))
  addPhotos(
    @Param('id') id: string,
    @CurrentUser() user: JwtPayload,
    @UploadedFiles(
      new PhotoFilePipe({
        validators: [new MaxFileSizeValidator({ maxSize: 5 * 1024 * 1024 })],
        fileIsRequired: true,
      }),
    )
    files: Express.Multer.File[],
  ) {
    return this.spacesService.addPhotos(
      id,
      user,
      files.map((f) => f.filename),
    );
  }

  // GET /spaces/:id/photos/:photoId/presign — get a full presigned photo URL
  @Get(':id/photos/:photoId/presign')
  presignPhoto(
    @Param('id') id: string,
    @Param('photoId') photoId: string,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.spacesService.getPhotoPresignedUrl(id, photoId, user);
  }

  // DELETE /spaces/:id/photos/:photoId
  @Delete(':id/photos/:photoId')
  deletePhoto(
    @Param('id') id: string,
    @Param('photoId') photoId: string,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.spacesService.deletePhoto(id, photoId, user);
  }
}
